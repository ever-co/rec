/**
 * `DELETE /api/v1/auth/user` (`AuthOrchestratorService.deleteUser`): deleting an account removes
 * its database record `users/<uid>`, which holds the email, the display name, the screenshot and
 * video records and the stored OAuth tokens (Google Drive, Dropbox, Jira). The record goes only
 * once the sign-in account is gone, and workspaces, shares and the data of other users stay as they
 * are. What could not be deleted then is deleted by the sweep (`AccountDeletionSweepService`). The Ever ID links of the account (`ever_identities/<key>`,
 * which holds the e-mail, the Ever ID subject and the person id, and `ever_identities_by_uid/<uid>`)
 * go too, removed by the Ever ID module's handler of the deleted-account event.
 */
import { Logger } from '@nestjs/common';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { InMemoryFirebaseApp } from '../../../../test/support/in-memory-firebase';
import {
  ACCOUNT_DELETION_MARK_KEPT_MS,
  ACCOUNT_DELETIONS_PATH,
} from '../../../common/account-deletion-marks';
import { EVER_COUNTER_EVENTS } from '../../../common/events/ever-counters.events';
import { ResStatusEnum } from '../../../enums/ResStatusEnum';
import { EverIdAccountDeletedListener } from '../../ever-id/services/ever-id-account-deleted.listener';
import { EverIdLinkService } from '../../ever-id/services/ever-id-link.service';
import { FirebaseAdminService } from '../../firebase/services/firebase-admin.service';
import { AccountDeletionSweepService } from './account-deletion-sweep.service';
import { AuthOrchestratorService } from './auth-orchestrator.service';
import { UserProfileService } from './user-profile.service';
import { UserService } from './user.service';

describe('deleting an account', () => {
  let firebase: InMemoryFirebaseApp;
  let events: EventEmitter2;
  let everId: TestingModule;
  let links: EverIdLinkService;
  let failAuthDeletion: boolean;
  let failRecordRemoval: boolean;
  let failLinkLookup: boolean;
  let failFiles: boolean;
  let failSignInLookup: boolean;

  const firebaseAdmin = () =>
    ({
      getDatabaseRef: (path: string) => {
        const ref = firebase.db.ref(path);
        if (failRecordRemoval && path === 'users/uid-1') {
          ref.remove = () => Promise.reject(new Error('database/unavailable'));
        }
        if (failLinkLookup && path === 'ever_identities_by_uid/uid-1') {
          ref.get = () => Promise.reject(new Error('database/unavailable'));
        }
        return ref;
      },
      getStorageBucket: () =>
        failFiles
          ? Object.assign(Object.create(firebase.bucket), {
              deleteFiles: () =>
                Promise.reject(new Error('storage/unavailable')),
            })
          : firebase.bucket,
      getUser: (uid: string) =>
        failSignInLookup
          ? Promise.reject(new Error('app/network-error'))
          : firebase.authService.getUser(uid),
      deleteUser: async (uid: string) => {
        if (failAuthDeletion) {
          throw new Error('auth/internal-error');
        }
        // As the Admin SDK does for an account that is already gone.
        if (!firebase.authService.users.has(uid)) {
          throw Object.assign(new Error('There is no user record.'), {
            code: 'auth/user-not-found',
          });
        }
        await firebase.authService.deleteUser(uid);
      },
    }) as any;

  const removeShared = jest.fn(async () => null);

  const orchestrator = () =>
    new AuthOrchestratorService(
      new UserService(firebaseAdmin(), events),
      {} as any,
      {} as any,
      {} as any,
      new UserProfileService(firebaseAdmin(), events),
      { deleteShared: removeShared } as any,
      events,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  beforeEach(async () => {
    firebase = new InMemoryFirebaseApp();
    // The app's event bus with the Ever ID module's handler of a deleted account, as wired by Nest.
    everId = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        { provide: FirebaseAdminService, useValue: firebaseAdmin() },
        EverIdLinkService,
        EverIdAccountDeletedListener,
      ],
    }).compile();
    await everId.init();
    events = everId.get(EventEmitter2);
    links = everId.get(EverIdLinkService);
    failAuthDeletion = false;
    failRecordRemoval = false;
    failLinkLookup = false;
    failFiles = false;
    failSignInLookup = false;
    removeShared.mockReset().mockResolvedValue(null);

    firebase.authService.addUser({ uid: 'uid-1', email: 'one@example.test' });
    firebase.authService.addUser({ uid: 'uid-2', email: 'two@example.test' });
    await firebase.db.ref('users/uid-1').set({
      email: 'one@example.test',
      displayName: 'One',
      googleAPISCredentials: {
        credentials: {
          access_token: 'access-one',
          refresh_token: 'refresh-one',
          expiry_date: 1,
        },
        email: 'one@example.test',
      },
      dropboxAPICredentials: { credentials: { refresh_token: 'dbx-one' } },
      screenshots: { s1: { title: 'a', refName: 'a.png' } },
      videos: { v1: { title: 'v', refName: 'v.webm' } },
    });
    await firebase.db.ref('users/uid-2').set({
      email: 'two@example.test',
      displayName: 'Two',
      screenshots: { s2: { title: 'b', refName: 'b.png' } },
    });
    await firebase.db.ref('workspaces/ws-1').set({
      name: 'Team',
      admin: 'uid-2',
      members: [{ id: 'uid-2' }, { id: 'uid-1' }],
    });
    await firebase.db.ref('shared/share-2').set({ uid: 'uid-2' });
    firebase.bucket.objects.set(
      'users/uid-1/screenshots/a.png',
      Buffer.alloc(10, 1),
    );
    firebase.bucket.objects.set(
      'users/uid-2/screenshots/b.png',
      Buffer.alloc(10, 1),
    );
    // uid-1 signs in with two Ever IDs, uid-2 with one.
    await links.link({
      issuer: 'https://id.example.test',
      subject: 'subject-one',
      uid: 'uid-1',
      everPersonId: 'person-one',
      emailAtLink: 'one@example.test',
      linkMethod: 'jit',
    });
    await links.link({
      issuer: 'https://other-id.example.test',
      subject: 'subject-one',
      uid: 'uid-1',
      emailAtLink: 'one@example.test',
      linkMethod: 'explicit',
    });
    await links.link({
      issuer: 'https://id.example.test',
      subject: 'subject-two',
      uid: 'uid-2',
      everPersonId: 'person-two',
      emailAtLink: 'two@example.test',
      linkMethod: 'jit',
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await everId.close();
  });

  it('removes the record users/<uid> with its stored OAuth tokens', async () => {
    const result = await orchestrator().deleteUser('uid-1');

    expect(result.status).toBe(ResStatusEnum.success);
    expect(removeShared).toHaveBeenCalledWith('uid-1');
    expect(firebase.authService.users.has('uid-1')).toBe(false);
    expect([...firebase.bucket.objects.keys()]).toEqual([
      'users/uid-2/screenshots/b.png',
    ]);
    expect(firebase.db.dump('users/uid-1')).toBeNull();
  });

  it('removes the Ever ID links of the account and keeps those of other users', async () => {
    const result = await orchestrator().deleteUser('uid-1');

    expect(result.status).toBe(ResStatusEnum.success);
    const remaining = Object.values(
      (firebase.db.dump('ever_identities') ?? {}) as Record<
        string,
        { uid: string }
      >,
    );
    expect(remaining.map((link) => link.uid)).toEqual(['uid-2']);
    expect(firebase.db.dump('ever_identities_by_uid/uid-1')).toBeNull();
    await expect(links.listForUser('uid-2')).resolves.toEqual([
      expect.objectContaining({ subject: 'subject-two' }),
    ]);
    // Nothing in the database holds the e-mail address of the deleted account any more.
    expect(JSON.stringify(firebase.db.dump())).not.toContain(
      'one@example.test',
    );
  });

  it('logs a failure to remove the Ever ID links and still deletes the account', async () => {
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    failLinkLookup = true;

    const result = await orchestrator().deleteUser('uid-1');

    expect(result.status).toBe(ResStatusEnum.success);
    expect(firebase.authService.users.has('uid-1')).toBe(false);
    expect(firebase.db.dump('users/uid-1')).toBeNull();
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('ever_id.link result=removal_failed'),
      expect.anything(),
    );
  });

  it('leaves workspaces, shares and the data of other users unchanged', async () => {
    const before = {
      user: firebase.db.dump('users/uid-2'),
      workspace: firebase.db.dump('workspaces/ws-1'),
      shared: firebase.db.dump('shared'),
    };

    await orchestrator().deleteUser('uid-1');

    expect(firebase.db.dump('users/uid-2')).toEqual(before.user);
    expect(firebase.db.dump('workspaces/ws-1')).toEqual(before.workspace);
    expect(firebase.db.dump('shared')).toEqual(before.shared);
    expect(firebase.authService.users.has('uid-2')).toBe(true);
  });

  it('keeps the record when the sign-in account could not be deleted', async () => {
    failAuthDeletion = true;

    const result = await orchestrator().deleteUser('uid-1');

    expect(result.status).toBe(ResStatusEnum.error);
    expect(firebase.authService.users.has('uid-1')).toBe(true);
    expect(firebase.db.dump('users/uid-1')).toMatchObject({
      email: 'one@example.test',
      googleAPISCredentials: {
        credentials: { refresh_token: 'refresh-one' },
      },
    });
    // The account can still sign in with its Ever IDs.
    await expect(links.listForUser('uid-1')).resolves.toHaveLength(2);
  });

  describe('once the sign-in account is gone and something else is left', () => {
    const START = Date.UTC(2026, 11, 19, 9, 0, 0);
    let now: number;

    /** The sweep that every API process runs each hour. */
    const sweep = () =>
      new AccountDeletionSweepService(
        new UserService(firebaseAdmin(), events),
        orchestrator(),
      ).sweep();
    const marks = (): any[] =>
      Object.values(firebase.db.dump(`${ACCOUNT_DELETIONS_PATH}/uid-1`) ?? {});
    const open = { startedAt: START, aliveAt: START, unfinished: true };
    const files = () => [...firebase.bucket.objects.keys()];
    /** Nothing of uid-1 is left, and everything of uid-2. */
    const expectOnlyTheOtherUser = () => {
      expect(firebase.authService.users.has('uid-1')).toBe(false);
      expect(files()).toEqual(['users/uid-2/screenshots/b.png']);
      expect(firebase.db.dump('users/uid-1')).toBeNull();
      expect(firebase.db.dump('ever_identities_by_uid/uid-1')).toBeNull();
      expect(JSON.stringify(firebase.db.dump())).not.toContain(
        'one@example.test',
      );
      expect(firebase.authService.users.has('uid-2')).toBe(true);
      expect(firebase.db.dump('users/uid-2')).not.toBeNull();
    };

    beforeEach(() => {
      now = START;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    it('its files: the e-mail, the tokens and the Ever ID links go at once, the files with the sweep', async () => {
      failFiles = true;

      const result = await orchestrator().deleteUser('uid-1');

      // Its owner cannot sign in again, so cannot be asked to delete it again.
      expect(result.status).toBe(ResStatusEnum.success);
      expect(firebase.authService.users.has('uid-1')).toBe(false);
      expect(JSON.stringify(firebase.db.dump())).not.toContain(
        'one@example.test',
      );
      expect(files()).toContain('users/uid-1/screenshots/a.png');
      expect(marks()).toEqual([open]);

      failFiles = false;
      await sweep();

      expectOnlyTheOtherUser();
      expect(marks()).toEqual([{ startedAt: START, deletedAt: START }]);
    });

    it.each([
      [
        'Ever ID links',
        () => (failLinkLookup = true),
        () => (failLinkLookup = false),
      ],
      [
        'shares',
        () => removeShared.mockRejectedValue(new Error('database/unavailable')),
        () => removeShared.mockReset().mockResolvedValue(null),
      ],
    ])('its %s: the sweep deletes them', async (_name, fail, recover) => {
      fail();
      expect((await orchestrator().deleteUser('uid-1')).status).toBe(
        ResStatusEnum.success,
      );
      await sweep();
      expect(marks()).toEqual([open]);

      recover();
      await sweep();

      expectOnlyTheOtherUser();
      expect(removeShared).toHaveBeenLastCalledWith('uid-1');
      expect(marks()).toEqual([{ startedAt: START, deletedAt: START }]);
    });

    it('its record: the sweep tries again until it is gone, however long that takes', async () => {
      const counted: unknown[] = [];
      events.on(EVER_COUNTER_EVENTS.userDeleted, (event) =>
        counted.push(event),
      );
      failRecordRemoval = true;
      expect((await orchestrator().deleteUser('uid-1')).status).toBe(
        ResStatusEnum.success,
      );

      now = START + 3 * ACCOUNT_DELETION_MARK_KEPT_MS;
      await sweep();
      expect(firebase.db.dump('users/uid-1')).not.toBeNull();
      expect(marks()).toEqual([open]);

      failRecordRemoval = false;
      await sweep();
      expectOnlyTheOtherUser();
      expect(marks()).toEqual([{ startedAt: START, deletedAt: now }]);
      expect(counted).toHaveLength(1);

      // Over: the mark goes a day later.
      now += ACCOUNT_DELETION_MARK_KEPT_MS + 1;
      await sweep();
      expect(marks()).toEqual([]);
    });

    it('everything, since the process stopped: the sweep finishes it once the mark is a day old', async () => {
      await new UserService(firebaseAdmin(), events).markDeletion('uid-1');
      await firebase.authService.deleteUser('uid-1');

      // It may still run in another process.
      now = START + ACCOUNT_DELETION_MARK_KEPT_MS;
      await sweep();
      expect(firebase.db.dump('users/uid-1')).not.toBeNull();

      now += 1;
      await sweep();
      expectOnlyTheOtherUser();
      expect(marks()).toEqual([{ startedAt: START, deletedAt: now }]);
    });

    it('while the sweep looks: it leaves the mark that a deletion wrote meanwhile to the next sweep', async () => {
      const users = new UserService(firebaseAdmin(), events);
      const run = await users.markDeletion('uid-1');
      now = START + ACCOUNT_DELETION_MARK_KEPT_MS + 1;
      // The deletion was only silent for a day: it goes on right after the lookup found the account.
      const lookup = firebase.authService.getUser.bind(firebase.authService);
      jest
        .spyOn(firebase.authService, 'getUser')
        .mockImplementationOnce(async (uid: string) => {
          const user = await lookup(uid);
          await firebase.authService.deleteUser(uid);
          await run.end('unfinished');
          return user;
        });

      await sweep();
      expect(marks()).toEqual([
        { startedAt: START, aliveAt: now, unfinished: true },
      ]);

      await sweep();
      expectOnlyTheOtherUser();
    });

    it('the sweep deletes nothing of an account that is still there, and it can create workspaces again', async () => {
      failAuthDeletion = true;
      failSignInLookup = true;
      const before = firebase.db.dump('users/uid-1');

      // Neither the deletion nor the lookup is answered, so nobody can tell.
      expect((await orchestrator().deleteUser('uid-1')).status).toBe(
        ResStatusEnum.error,
      );
      await sweep();
      expect(marks()).toEqual([open]);

      failSignInLookup = false;
      await sweep();

      expect(marks()).toEqual([]);
      expect(firebase.authService.users.has('uid-1')).toBe(true);
      expect(firebase.db.dump('users/uid-1')).toEqual(before);
      await expect(links.listForUser('uid-1')).resolves.toHaveLength(2);
    });
  });
});
