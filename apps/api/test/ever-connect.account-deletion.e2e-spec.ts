/**
 * Both ways an account is deleted, in the app as it is wired: by its owner
 * (`DELETE /api/v1/auth/user`), with and without the Ever Platform connection loaded, and for Ever
 * Platform (a person's deletion request), which runs the same deletion. Each marks the account once
 * as being deleted, before anything is checked or deleted, and leaves no mark on an account it kept.
 */
import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ACCOUNT_DELETIONS_PATH } from '../src/common/account-deletion-marks';
import { AccountDeletionSweepService } from '../src/module/auth/services/account-deletion-sweep.service';
import { UserProfileService } from '../src/module/auth/services/user-profile.service';
import { UserService } from '../src/module/auth/services/user.service';
import { EverConnectClientService } from '../src/module/ever-connect/services/ever-connect-client.service';
import { EverConnectPersonService } from '../src/module/ever-connect/services/ever-connect-person.service';
import {
  ConnectTestApp,
  createConnectTestApp,
} from './support/ever-connect-app';

const UID = 'uid-1';
const ISSUER = 'https://auth.ever.co';

let mockDatabase: () => unknown;

// The shares are read and removed through the default Firebase app.
jest.mock('firebase-admin', () => ({
  ...jest.requireActual('firebase-admin'),
  database: () => mockDatabase(),
}));

describe('the mark of an account deletion', () => {
  let t: ConnectTestApp;

  const start = async (env: Record<string, string | undefined> = {}) => {
    t = await createConnectTestApp({ env });
    mockDatabase = () => t.firebase.database();
  };

  const marks = (): any[] =>
    Object.values(t.firebase.db.dump(`${ACCOUNT_DELETIONS_PATH}/${UID}`) ?? {});

  /** Records the marks there are when the deletion checks the account's workspaces. */
  const marksAtTheCheck = () => {
    const users = t.get<UserService>(UserService);
    const check = users.workspacesAdministeredBy.bind(users);
    const seen: any[][] = [];
    jest
      .spyOn(users, 'workspacesAdministeredBy')
      .mockImplementation((uid: string) => {
        seen.push(marks());
        return check(uid);
      });
    return seen;
  };

  afterEach(async () => {
    jest.restoreAllMocks();
    await t?.close();
  });

  it.each([
    ['switched off', undefined],
    ['loaded', 'true'],
  ])(
    'DELETE /auth/user, the Ever Platform connection %s',
    async (_name, enabled) => {
      await start({ EVER_CONNECT_ENABLED: enabled });
      expect(t.loaded).toBe(enabled === 'true');
      const token = await t.signIn(UID);
      t.firebase.db.write(['users', UID], {
        email: `${UID}@example.test`,
        workspaceIds: ['ws-1'],
      });
      t.seedWorkspace('ws-1', UID, [UID, 'uid-2'], 'Design team');
      const seen = marksAtTheCheck();
      const remove = () =>
        t
          .http()
          .delete('/api/v1/auth/user')
          .set('Authorization', `Bearer ${token}`);

      // Its admin: the account is kept, without a mark.
      const refused = await remove();
      expect(refused.status).toBe(409);
      expect(refused.body.error).toMatchObject({ code: 'workspace_admin' });
      expect(marks()).toEqual([]);

      t.firebase.db.write(['workspaces', 'ws-1', 'admin'], 'uid-2');
      const deleted = await remove();
      expect(deleted.status).toBe(200);
      expect(t.firebase.authService.users.has(UID)).toBe(false);

      const startedOnly = [{ startedAt: expect.any(Number) }];
      expect(seen).toEqual([startedOnly, startedOnly]);
      expect(marks()).toEqual([
        { startedAt: expect.any(Number), deletedAt: expect.any(Number) },
      ]);
    },
  );

  it('the files cannot be deleted: the owner cannot try again, and the sweep finishes it', async () => {
    await start();
    const token = await t.signIn(UID);
    const file = `users/${UID}/screenshots/a.png`;
    t.firebase.db.write(['users', UID], { email: `${UID}@example.test` });
    t.firebase.bucket.objects.set(file, Buffer.alloc(10, 1));
    t.firebase.db.write(['shared', 'share-1'], { uid: UID });
    jest
      .spyOn(t.get<UserProfileService>(UserProfileService), 'deleteUserFiles')
      .mockRejectedValueOnce(new Error('storage/unavailable'));
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const remove = () =>
      t
        .http()
        .delete('/api/v1/auth/user')
        .set('Authorization', `Bearer ${token}`);

    expect((await remove()).status).toBe(200);

    expect((await remove()).status).toBe(401);
    expect(t.firebase.db.dump(`users/${UID}`)).toBeNull();
    expect(t.firebase.db.dump('shared')).toBeNull();
    expect(t.firebase.bucket.objects.has(file)).toBe(true);
    expect(marks()).toEqual([expect.objectContaining({ unfinished: true })]);
    log.mockRestore();

    await t
      .get<AccountDeletionSweepService>(AccountDeletionSweepService)
      .sweep();

    expect(t.firebase.bucket.objects.has(file)).toBe(false);
    expect(marks()).toEqual([
      { startedAt: expect.any(Number), deletedAt: expect.any(Number) },
    ]);
  });

  it('a deletion for Ever Platform marks the account once, though it runs the same deletion', async () => {
    await start({
      EVER_CONNECT_ENABLED: 'true',
      EVER_CONNECT_PERSON_DELETION_ENABLED: 'true',
    });
    await t.signIn(UID);
    t.firebase.db.write(['users', UID], { email: `${UID}@example.test` });
    t.firebase.db.write(['ever_identities', 'k1'], {
      issuer: ISSUER,
      subject: 'subject-1',
      uid: UID,
    });
    // What is sent to Ever Platform is not under test.
    jest
      .spyOn(t.get<EverConnectClientService>(EverConnectClientService), 'run')
      .mockResolvedValue(undefined);
    const person = t.get<EverConnectPersonService>(EverConnectPersonService);
    const request = () =>
      t.firebase.db.dump('ever_connect/person_requests/job-1');

    // The check of the shared deletion fails: the account is kept, without a mark.
    const check = jest
      .spyOn(t.get<UserService>(UserService), 'workspacesAdministeredBy')
      .mockRejectedValueOnce(new Error('database/unavailable'));
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await person.onDeletionRequested({
      job_id: 'job-1',
      subject_hashes: [
        createHash('sha256').update(`${ISSUER}#subject-1`).digest('hex'),
      ],
    });
    expect(request()).toMatchObject({ result: 'failed', incomplete: true });
    expect(t.firebase.authService.users.has(UID)).toBe(true);
    expect(marks()).toEqual([]);
    check.mockRestore();
    log.mockRestore();

    // Run again with the heartbeat, it completes.
    const seen = marksAtTheCheck();
    await person.retryPersonRequests();

    expect(request()).toMatchObject({ result: 'deleted' });
    expect(t.firebase.authService.users.has(UID)).toBe(false);
    expect(t.firebase.db.dump(`users/${UID}`)).toBeNull();
    expect(seen).toEqual([[{ startedAt: t.clock.now }]]);
    expect(marks()).toEqual([
      { startedAt: t.clock.now, deletedAt: t.clock.now },
    ]);
  });
});
