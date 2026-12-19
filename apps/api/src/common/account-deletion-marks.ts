import type * as admin from 'firebase-admin';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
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
 * its last check of what holds the account. Removed when the account was kept; once nothing of it
 * is left, `deletedAt` is set. While the deletion runs, `aliveAt` is set again every
 * {@link ACCOUNT_DELETION_MARK_BEAT_MS}. `unfinished` is set when it ended and left something to
 * finish ({@link AccountDeletionMarks.sweep}).
 */
export interface AccountDeletionMark {
  startedAt: number;
  aliveAt?: number;
  deletedAt?: number;
  unfinished?: boolean;
}

/**
 * How a deletion of an account ended:
 * - `kept`: the sign-in account is still there;
 * - `unknown`: Firebase answered neither the deletion of the sign-in account nor the lookup after it;
 * - `unfinished`: the sign-in account is gone, and something else of the account is left;
 * - `deleted`: nothing is left.
 */
export type AccountDeletionOutcome =
  | 'kept'
  | 'unknown'
  | 'unfinished'
  | 'deleted';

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
  /**
   * Ends the attempt. `kept`: the mark goes, and the account can create workspaces again. Any other
   * outcome: the mark counts for {@link ACCOUNT_DELETION_MARK_KEPT_MS} more, and unless the account
   * is `deleted`, the sweep finishes the deletion.
   */
  end(outcome: AccountDeletionOutcome): Promise<void>;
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
      end: (outcome) => {
        if (outcome === 'kept') return mark.remove();
        // The whole mark again, as a renewal does: without its start it would not count.
        const ended: AccountDeletionMark =
          outcome === 'deleted'
            ? { ...begun, deletedAt: this.clock() }
            : { ...begun, aliveAt: this.clock(), unfinished: true };
        return mark.update(ended);
      },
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
   * Removes the marks of the deletions that are over (a day after they ended), and has `finish`
   * finish the deletions left open ({@link isLeftOpen}), one account after the other; answers how
   * many marks it removed. `finish` looks whether the sign-in account is gone, deletes what is left
   * of the account if so, and never throws. A `kept` account loses the mark, so it can create
   * workspaces again; a `deleted` one keeps it for another day; any other mark stays for the next
   * sweep, however old it is, since it is all that still tells of the deletion.
   *
   * A deletion still running renews its mark, so it is left alone while a renewal reaches the
   * database at least once a day. Only the mark that was read is changed, in a transaction: one
   * renewed or ended since then stays for the next sweep. Two processes may sweep at the same time: what is left of
   * an account can be deleted twice.
   */
  async sweep(
    finish: (uid: string) => Promise<AccountDeletionOutcome>,
    now = this.clock(),
  ): Promise<number> {
    const all = ((await this.ref(ACCOUNT_DELETIONS_PATH).get()).val() ??
      {}) as Record<string, Record<string, AccountDeletionMark>>;
    let removed = 0;
    for (const [uid, runs] of Object.entries(all)) {
      const marks = Object.entries(runs ?? {});
      for (const [run, mark] of marks) {
        if (isOver(mark, now) && (await this.settle(uid, run, mark, null))) {
          removed += 1;
        }
      }
      const open = marks.filter(([, mark]) => isLeftOpen(mark, now));
      if (open.length) removed += await this.finishOpen(uid, open, finish);
    }
    return removed;
  }

  /** The part of {@link sweep} for the marks one account has left open. */
  private async finishOpen(
    uid: string,
    open: [run: string, mark: AccountDeletionMark][],
    finish: (uid: string) => Promise<AccountDeletionOutcome>,
  ): Promise<number> {
    const outcome = await finish(uid);
    if (outcome !== 'kept' && outcome !== 'deleted') return 0;
    let removed = 0;
    for (const [run, mark] of open) {
      const ended =
        outcome === 'kept'
          ? null
          : { startedAt: mark.startedAt, deletedAt: this.clock() };
      const settled = await this.settle(uid, run, mark, ended);
      if (settled && !ended) removed += 1;
    }
    return removed;
  }

  /** Writes `next` in place of the mark if it is still the one that was `read`; answers whether it did. */
  private async settle(
    uid: string,
    run: string,
    read: AccountDeletionMark,
    next: AccountDeletionMark | null,
  ): Promise<boolean> {
    let found = false;
    const { committed } = await this.ref(
      `${ACCOUNT_DELETIONS_PATH}/${uid}/${run}`,
    ).transaction((current: AccountDeletionMark | null) => {
      found = current !== null;
      // Not read yet, or removed meanwhile: there is nothing to write over.
      if (current === null) return null;
      return isDeepStrictEqual(current, read) ? next : undefined;
    });
    return committed && found;
  }
}

/** The mark of a deletion that ended a day ago, or one without its start (never written here). */
function isOver(mark: AccountDeletionMark | null, now: number): boolean {
  return (
    typeof mark?.startedAt !== 'number' ||
    (typeof mark.deletedAt === 'number' && isExpired(mark, now))
  );
}

/**
 * The mark of a deletion that nobody is working on and that may have left something of the account:
 * it ended `unfinished`, or it gave no sign of life for a day (its process stopped).
 */
function isLeftOpen(mark: AccountDeletionMark | null, now: number): boolean {
  return (
    typeof mark?.startedAt === 'number' &&
    typeof mark.deletedAt !== 'number' &&
    (mark.unfinished === true || isExpired(mark, now))
  );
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
