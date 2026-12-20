import { InMemoryFirebaseApp } from '../../../../test/support/in-memory-firebase';
import { findHalfDeletedAccounts } from './half-deleted-accounts';

describe('the accounts that a deletion left half deleted', () => {
  let firebase: InMemoryFirebaseApp;
  let fetched: jest.SpyInstance;
  let status: number;
  const environment = process.env;

  const find = () =>
    findHalfDeletedAccounts(
      Object.assign(firebase, {
        options: {
          databaseURL: 'https://rec.example.test',
          credential: { getAccessToken: async () => ({ access_token: 'key' }) },
        },
      }) as any,
    );
  const left = (uid: string, what: object = {}) => ({
    uid,
    record: false,
    everIdLinks: false,
    shares: 0,
    files: 0,
    bytes: 0,
    beingDeleted: false,
    ...what,
  });

  beforeEach(async () => {
    firebase = new InMemoryFirebaseApp();
    status = 200;
    process.env = { ...environment };
    delete process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    // The REST API of the database: only the keys, as `shallow` asks for.
    fetched = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      const { pathname } = new URL(String(url));
      const value = firebase.db.dump(pathname.slice(1, -'.json'.length));
      const keys = value && Object.keys(value).map((key) => [key, true]);
      return Response.json(keys && Object.fromEntries(keys), { status });
    });
    await firebase.authService.createUser({
      uid: 'there',
      email: 'there@example.test',
    });
    firebase.db.write(['users', 'there'], { email: 'there@example.test' });
    firebase.db.write(['shared', 's-1'], { uid: 'there' });
    firebase.bucket.objects.set('users/there/videos/v.webm', Buffer.alloc(5));
  });

  afterEach(() => {
    process.env = environment;
    jest.restoreAllMocks();
  });

  it('finds nothing where every account can sign in', async () => {
    await expect(find()).resolves.toEqual({
      signInAccounts: 1,
      halfDeleted: [],
    });
  });

  it('finds each thing that can be left, also on its own', async () => {
    firebase.db.write(['users', 'a'], { email: 'a@example.test' });
    firebase.db.write(['ever_identities_by_uid', 'b'], { link: true });
    firebase.db.write(['shared', 's-2'], { uid: 'c' });
    firebase.db.write(['sharedVideos', 's-3'], { uid: 'c' });
    firebase.bucket.objects.set('users/d/videos/v.webm', Buffer.alloc(70));
    firebase.bucket.objects.set('users/d/screenshots/i.png', Buffer.alloc(3));

    const { halfDeleted } = await find();

    expect(halfDeleted).toEqual([
      left('a', { record: true }),
      left('b', { everIdLinks: true }),
      left('c', { shares: 2 }),
      left('d', { files: 2, bytes: 73 }),
    ]);
  });

  it('finds an Ever ID link that is not in the list of its account', async () => {
    firebase.db.write(['ever_identities', 'key'], {
      uid: 'a',
      emailAtLink: 'a@example.test',
    });

    const found = await find();

    expect(found.halfDeleted).toEqual([left('a', { everIdLinks: true })]);
    expect(JSON.stringify(found)).not.toContain('@');
  });

  it('reads the files and the sign-in accounts past the first page', async () => {
    for (let i = 0; i < 1001; i++) {
      const uid = `user-${i}`;
      await firebase.authService.createUser({
        uid,
        email: `${uid}@example.test`,
      });
      firebase.bucket.objects.set(`users/${uid}/videos/v`, Buffer.alloc(1));
    }
    firebase.bucket.objects.set('users/zz/videos/v', Buffer.alloc(1));

    await expect(find()).resolves.toEqual({
      signInAccounts: 1002,
      halfDeleted: [left('zz', { files: 1, bytes: 1 })],
    });
  });

  it('says which deletions the API is still at', async () => {
    const marks = {
      open: { startedAt: 1, aliveAt: 2, unfinished: true },
      ended: { startedAt: 1, deletedAt: 2 },
    };
    for (const [uid, mark] of Object.entries(marks)) {
      firebase.db.write(['users', uid], { email: `${uid}@example.test` });
      firebase.db.write(['ever_connect', 'account_deletions', uid], {
        run: mark,
      });
    }

    const { halfDeleted } = await find();

    expect(halfDeleted).toEqual([
      left('open', { record: true, beingDeleted: true }),
      left('ended', { record: true }),
    ]);
  });

  it('asks for the ids of the records only, and gives no personal data', async () => {
    firebase.db.write(['users', 'a'], { email: 'a@example.test' });

    const found = await find();

    expect(fetched.mock.calls.map(([url]) => String(url))).toEqual([
      'https://rec.example.test/users.json?shallow=true',
      'https://rec.example.test/ever_identities_by_uid.json?shallow=true',
    ]);
    expect(JSON.stringify(found)).not.toContain('@');
  });

  it('asks the emulator when one is set, as the Admin SDK does', async () => {
    process.env.FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000';

    await find();

    expect(String(fetched.mock.calls[0][0])).toBe(
      'http://127.0.0.1:9000/users.json?ns=rec&shallow=true',
    );
  });

  it('changes nothing', async () => {
    firebase.db.write(['users', 'a'], { email: 'a@example.test' });
    const before = JSON.stringify(firebase.db.dump(''));

    await find();

    expect(JSON.stringify(firebase.db.dump(''))).toBe(before);
    expect(firebase.bucket.objects.size).toBe(1);
  });

  it('gives no list when the project has no sign-in accounts, or the database refuses', async () => {
    status = 401;
    await expect(find()).rejects.toThrow('Cannot list users: HTTP 401');
    status = 200;
    firebase.authService.users.clear();
    await expect(find()).rejects.toThrow('is it the right one?');
  });
});
