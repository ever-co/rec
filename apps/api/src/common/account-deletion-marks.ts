import type * as admin from 'firebase-admin';
import { randomUUID } from 'node:crypto';
import { isDbKey } from './db-key';

/**
 * The marks of the account deletions under way, whoever asked for them: the account's owner
 * (`DELETE /api/v1/auth/user`) or Ever Platform (`EverConnectPersonService`). Rec makes an account
 * a workspace's admin only when it creates the workspace. A deletion marks the account before it
 * checks whether the account administers a workspace; the creation reads the marks once it wrote
 * the workspace, and undoes it when there is one. So one of the two always sees the other: the
 * account is kept, or its new workspace is undone.
 *
 * Used with and without the optional Ever Platform connection. The path stays where that module
 * first put it, so processes of two versions running side by side see each other's marks.
 */
export const ACCOUNT_DELETIONS_PATH = 'ever_connect/account_deletions';

/**
 * `ever_connect/account_deletions/<uid>/<run>`: one attempt to delete the account, from just before
 * its last check of what holds the account. Removed when the account was kept; once it is deleted,
 * `deletedAt` is set. While the deletion runs, `aliveAt` is set again every
 * {@link ACCOUNT_DELETION_MARK_BEAT_MS}.
 */
export interface AccountDeletionMark {
  startedAt: number;
  aliveAt?: number;
  deletedAt?: number;
}

/**
 * How long an account deletion's mark counts after its last sign of life (its start, a beat while
 * the deletion runs, or its end): far longer than any request that may still be making the account
 * a workspace's admin. A deletion still running keeps its mark however long it takes, as long as
 * its renewals reach the database (a whole day of failed renewals loses it until the next one); an
 * attempt that never ended (the process stopped) no longer keeps the account from creating
 * workspaces.
 */
export const ACCOUNT_DELETION_MARK_KEPT_MS = 24 * 3600 * 1000;

/** How often a running account deletion renews its mark: well inside {@link ACCOUNT_DELETION_MARK_KEPT_MS}. */
export const ACCOUNT_DELETION_MARK_BEAT_MS = 3600 * 1000;

/** One marked attempt to delete an account (see {@link AccountDeletionMarks.start}). */
export interface AccountDeletionRun {
  /** Runs `work` (the deletion, or its check and the deletion) and renews the mark meanwhile. */
  whileMarked<T>(work: () => Promise<T>): Promise<T>;
  /** The account is kept: the mark goes, and the account can create workspaces again. */
  callOff(): Promise<void>;
  /** The account is deleted: the mark counts for {@link ACCOUNT_DELETION_MARK_KEPT_MS} more. */
  finish(): Promise<void>;
}

/** Writes, reads and clears the account deletion marks (Admin SDK; clients are denied there). */
export class AccountDeletionMarks {
  constructor(
    private readonly ref: (path: string) => admin.database.Reference,
    /** Called when a running deletion's mark could not be renewed; the next beat tries again. */
    private readonly onRenewalFailed: (error: unknown) => void,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** Marks one attempt to delete the account. Each attempt has its own mark. */
  async start(uid: string): Promise<AccountDeletionRun> {
    // `started` could not find the mark of any other uid.
    if (!isDbKey(uid)) throw new Error('The account id is not a database key.');
    const mark = this.ref(`${ACCOUNT_DELETIONS_PATH}/${uid}/${randomUUID()}`);
    const begun: AccountDeletionMark = { startedAt: this.clock() };
    await mark.set(begun);
    return {
      whileMarked: async (work) => {
        // The whole mark is written again: one the sweep removed (renewals failed for a day)
        // comes back.
        const beat = setInterval(() => {
          const alive: AccountDeletionMark = {
            ...begun,
            aliveAt: this.clock(),
          };
          mark.update(alive).catch(this.onRenewalFailed);
        }, ACCOUNT_DELETION_MARK_BEAT_MS);
        beat.unref?.();
        try {
          return await work();
        } finally {
          clearInterval(beat);
        }
      },
      callOff: () => mark.remove(),
      // The whole mark again, as a renewal does: without its start it would not count.
      finish: () => mark.update({ ...begun, deletedAt: this.clock() }),
    };
  }

  /**
   * Whether a deletion of the account has started and was not called off to keep the account. Read
   * from the database, so a deletion run by another process of this installation counts too. A
   * running deletion counts however long it takes (while its renewals reach the database at least
   * once a day), and a finished one for a day: a request made by the deleted account before it went
   * can then no longer make it a workspace's admin. A mark past its day no longer counts, whether
   * or not the {@link sweep} took it yet.
   */
  async started(uid: string): Promise<boolean> {
    if (!isDbKey(uid)) return false;
    const marks = (
      await this.ref(`${ACCOUNT_DELETIONS_PATH}/${uid}`).get()
    ).val() as Record<string, AccountDeletionMark> | null;
    if (!marks || typeof marks !== 'object') return false;
    const now = this.clock();
    return Object.values(marks).some((mark) => !isExpired(mark, now));
  }

  /**
   * Deletes the marks whose last sign of life (start, beat or end) is more than
   * {@link ACCOUNT_DELETION_MARK_KEPT_MS} ago, done or not; answers how many. A deletion still
   * running renews its mark, so it keeps it while a renewal reaches the database at least once a
   * day: each mark is removed in a transaction that checks it again, and one renewed since it was
   * read stays. After a whole day of failed renewals the mark goes, until the next renewal.
   */
  async sweep(now = this.clock()): Promise<number> {
    const all = ((await this.ref(ACCOUNT_DELETIONS_PATH).get()).val() ??
      {}) as Record<string, Record<string, AccountDeletionMark>>;
    const remove = async (path: string) => {
      let found = false;
      const { committed } = await this.ref(path).transaction(
        (current: AccountDeletionMark | null) => {
          found = current !== null;
          return current === null || isExpired(current, now) ? null : undefined;
        },
      );
      return committed && found;
    };
    const removals = Object.entries(all).flatMap(([uid, runs]) =>
      Object.entries(runs ?? {})
        .filter(([, mark]) => isExpired(mark, now))
        .map(([run]) => remove(`${ACCOUNT_DELETIONS_PATH}/${uid}/${run}`)),
    );
    return (await Promise.all(removals)).filter(Boolean).length;
  }
}

/** A mark without its start (never written here) is expired too. */
function isExpired(mark: AccountDeletionMark | null, now: number): boolean {
  if (typeof mark?.startedAt !== 'number') return true;
  const lastSignOfLife = Math.max(
    ...[mark.startedAt, mark.aliveAt, mark.deletedAt].filter(
      (time): time is number => typeof time === 'number',
    ),
  );
  return lastSignOfLife < now - ACCOUNT_DELETION_MARK_KEPT_MS;
}
