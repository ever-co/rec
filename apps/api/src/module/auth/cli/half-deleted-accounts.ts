import type * as admin from 'firebase-admin';
import {
  ACCOUNT_DELETIONS_PATH,
  AccountDeletionMark,
} from '../../../common/account-deletion-marks';
import { EVER_ID_LINK_ROOTS } from '../../ever-id/services/ever-id-link.service';

const PAGE = 1000;

/** What is still stored for an account that can no longer sign in: its id and counts, nothing else. */
export interface HalfDeletedAccount {
  uid: string;
  /** Its record `users/<uid>`, with the e-mail address and any Drive, Dropbox and Jira tokens. */
  record: boolean;
  everIdLinks: boolean;
  /** Its public links to images and videos. */
  shares: number;
  files: number;
  bytes: number;
  /** A deletion of it is under way: the API finishes that one by itself. */
  beingDeleted: boolean;
}

export interface HalfDeletedAccounts {
  signInAccounts: number;
  halfDeleted: HalfDeletedAccount[];
}

/**
 * The accounts that have no Firebase sign-in account any more, but still have something that the
 * deletion of an account removes. Changes nothing. Of the records `users/<uid>` it reads only the
 * ids, and of the links nothing but the ids is in the result.
 */
export async function findHalfDeletedAccounts(
  app: admin.app.App,
): Promise<HalfDeletedAccounts> {
  const accounts = new Map<string, HalfDeletedAccount>();
  const account = (uid: string): HalfDeletedAccount => {
    const known = accounts.get(uid) ?? {
      uid,
      record: false,
      everIdLinks: false,
      shares: 0,
      files: 0,
      bytes: 0,
      beingDeleted: false,
    };
    accounts.set(uid, known);
    return known;
  };

  for (const uid of await keysOf(app, 'users')) account(uid).record = true;
  for (const uid of await keysOf(app, EVER_ID_LINK_ROOTS.byUid)) {
    account(uid).everIdLinks = true;
  }
  // A link can be missing in the list of its account, when only one of the two was written.
  const links = await read<{ uid?: string }>(app, EVER_ID_LINK_ROOTS.links);
  for (const { uid } of Object.values(links)) {
    if (uid) account(uid).everIdLinks = true;
  }
  for (const root of ['shared', 'sharedVideos']) {
    const shares = await read<{ uid?: string }>(app, root);
    for (const { uid } of Object.values(shares)) {
      if (uid) account(uid).shares += 1;
    }
  }
  await eachFile(app, 'users/', (name, bytes) => {
    const uid = name.split('/')[1];
    if (!uid) return;
    account(uid).files += 1;
    account(uid).bytes += bytes;
  });

  // Read after the data, so that an account created meanwhile is not taken for a deleted one.
  const signIns = await signInIds(app);
  if (signIns.size === 0) {
    throw new Error(
      'This Firebase project has no sign-in accounts at all: is it the right one?',
    );
  }
  const marks = await read<Record<string, AccountDeletionMark>>(
    app,
    ACCOUNT_DELETIONS_PATH,
  );

  const halfDeleted = [...accounts.values()]
    .filter(({ uid }) => !signIns.has(uid))
    .map((found) => ({
      ...found,
      beingDeleted: Object.values(marks[found.uid] ?? {}).some(
        (mark) => mark.deletedAt === undefined,
      ),
    }));
  return { signInAccounts: signIns.size, halfDeleted };
}

/** The keys under `path`, without what they hold: only the database's REST API can do that. */
async function keysOf(app: admin.app.App, path: string): Promise<string[]> {
  const url = new URL(app.options.databaseURL ?? '');
  const emulator = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (emulator) {
    if (!url.searchParams.has('ns')) {
      url.searchParams.set('ns', url.hostname.split('.')[0]);
    }
    url.protocol = 'http:';
    url.host = emulator;
  }
  url.pathname = `/${path}.json`;
  url.searchParams.set('shallow', 'true');
  // The emulator takes this fixed token, as the Admin SDK sends it.
  const token = emulator
    ? 'owner'
    : (await app.options.credential?.getAccessToken())?.access_token;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Cannot list ${path}: HTTP ${response.status}`);
  }
  return Object.keys((await response.json()) ?? {});
}

async function read<T>(
  app: admin.app.App,
  path: string,
): Promise<Record<string, T>> {
  return (await app.database().ref(path).get()).val() ?? {};
}

async function eachFile(
  app: admin.app.App,
  prefix: string,
  visit: (name: string, bytes: number) => void,
): Promise<void> {
  let pageToken: string | undefined;
  do {
    const [files, next] = await app.storage().bucket().getFiles({
      prefix,
      autoPaginate: false,
      maxResults: PAGE,
      pageToken,
    });
    for (const file of files) {
      visit(file.name, Number(file.metadata?.size) || 0);
    }
    pageToken = (next as { pageToken?: string } | null)?.pageToken;
  } while (pageToken);
}

async function signInIds(app: admin.app.App): Promise<Set<string>> {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await app.auth().listUsers(PAGE, pageToken);
    for (const { uid } of page.users) ids.add(uid);
    pageToken = page.pageToken;
  } while (pageToken);
  return ids;
}
