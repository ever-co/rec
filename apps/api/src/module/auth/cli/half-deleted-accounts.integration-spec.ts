import type * as admin from 'firebase-admin';
import {
  clearEmulators,
  emulatorApp,
  seedEmulators,
  SeedSummary,
} from '../../../../test/setup-emulators';
import { findHalfDeletedAccounts } from './half-deleted-accounts';

describe('half-deleted accounts on the Firebase emulators', () => {
  let app: admin.app.App;
  let seed: SeedSummary;

  beforeAll(async () => {
    app = emulatorApp();
    await clearEmulators(app);
    seed = await seedEmulators(app);
  });

  afterAll(async () => {
    await app.delete();
  });

  it('finds the account whose sign-in is gone, and no other', async () => {
    const before = await findHalfDeletedAccounts(app);
    expect(before.signInAccounts).toBe(seed.users);

    const uid = 'half-deleted';
    await app.database().ref(`users/${uid}`).set({ email: 'x@example.test' });
    await app.database().ref(`ever_identities_by_uid/${uid}/link`).set(true);
    await app.database().ref('shared/half-deleted-share').set({ uid });
    await app
      .storage()
      .bucket()
      .file(`users/${uid}/screenshots/a.png`)
      .save(Buffer.alloc(12, 7), { resumable: false });

    const after = await findHalfDeletedAccounts(app);
    expect(after.halfDeleted).toHaveLength(before.halfDeleted.length + 1);
    expect(after.halfDeleted).toContainEqual({
      uid,
      record: true,
      everIdLinks: true,
      shares: 1,
      files: 1,
      bytes: 12,
      beingDeleted: false,
    });
  });
});
