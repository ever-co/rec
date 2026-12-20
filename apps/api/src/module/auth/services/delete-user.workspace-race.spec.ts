/**
 * `DELETE /api/v1/auth/user` (`AuthOrchestratorService.deleteUser`) while the same account creates a
 * workspace in another tab, with the Ever Platform connection switched off (its module is not
 * loaded here). The deletion marks the account before it checks what the account administers, and
 * the creation reads the mark once it wrote the workspace: whatever the order, the account is kept
 * with its new workspace, or the workspace is undone and the account goes. The services are wired by
 * Nest, so a creation that is not given the marks fails here too.
 */
import { Logger } from '@nestjs/common';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FakeReference,
  InMemoryFirebaseApp,
} from '../../../../test/support/in-memory-firebase';
import {
  ACCOUNT_DELETION_MARK_BEAT_MS,
  ACCOUNT_DELETION_MARK_KEPT_MS,
  ACCOUNT_DELETIONS_PATH,
} from '../../../common/account-deletion-marks';
import { ResStatusEnum } from '../../../enums/ResStatusEnum';
import { FirebaseAdminService } from '../../firebase/services/firebase-admin.service';
import { WorkspaceMembersService } from '../../workspace/services/members.service';
import { WorkspaceUtilitiesService } from '../../workspace/services/utilities.service';
import { WorkspacesService } from '../../workspace/services/workspace.service';
import { AccountDeletionSweepService } from './account-deletion-sweep.service';
import { AuthOrchestratorService } from './auth-orchestrator.service';
import { UserProfileService } from './user-profile.service';
import { UserService } from './user.service';

let mockFirebase: InMemoryFirebaseApp;

jest.mock('firebase-admin', () => ({
  ...jest.requireActual('firebase-admin'),
  database: () => mockFirebase.database(),
  storage: () => mockFirebase.storage(),
}));

// Image resizing is not under test; this keeps the native module from loading.
jest.mock('sharp', () => ({ __esModule: true, default: jest.fn() }));

const UID = 'uid-1';
const NOW = Date.UTC(2026, 11, 19, 9, 0, 0);

const pathOf = (ref: FakeReference) =>
  (ref as unknown as { parts: string[] }).parts.join('/');
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('deleting an account while it creates a workspace', () => {
  let module: TestingModule;
  let users: UserService;
  let workspaces: WorkspacesService;
  let orchestrator: AuthOrchestratorService;
  let sweeps: AccountDeletionSweepService;
  let now: number;
  /** Runs in place of the deletion of the shares, so while the deletion runs. */
  const removeShared = jest.fn(async (): Promise<null> => null);
  /** The deletion of the sign-in account. */
  const deleteSignIn = jest.fn(async (uid: string) => {
    await mockFirebase.authService.deleteUser(uid);
  });

  const deleteAccount = () => orchestrator.deleteUser(UID);
  const createWorkspace = () =>
    workspaces.createNewWorkspace(UID, 'One', 'one@example.test', 'Mine');
  /** The names of the workspaces that name the account as their admin. */
  const administered = () =>
    Object.values(
      (mockFirebase.db.dump('workspaces') ?? {}) as Record<string, any>,
    )
      .filter((workspace) => workspace?.admin === UID)
      .map((workspace) => workspace.name);
  const signInExists = () => mockFirebase.authService.users.has(UID);
  const marks = (): any[] =>
    Object.values(
      mockFirebase.db.dump(`${ACCOUNT_DELETIONS_PATH}/${UID}`) ?? {},
    );

  /** Runs `then` once, right after the deletion checked what the account administers. */
  const afterTheCheck = (then: () => Promise<unknown>) => {
    const check = users.workspacesAdministeredBy.bind(users);
    jest
      .spyOn(users, 'workspacesAdministeredBy')
      .mockImplementationOnce(async (uid: string) => {
        const found = await check(uid);
        await then();
        return found;
      });
  };

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    removeShared.mockReset().mockResolvedValue(null);
    deleteSignIn.mockReset().mockImplementation(async (uid: string) => {
      await mockFirebase.authService.deleteUser(uid);
    });

    mockFirebase = new InMemoryFirebaseApp();
    mockFirebase.authService.addUser({ uid: UID, email: 'one@example.test' });
    // A member (not the admin) of someone else's workspace.
    mockFirebase.db.write(['users', UID], {
      email: 'one@example.test',
      displayName: 'One',
      workspaceIds: ['ws-1'],
    });
    mockFirebase.db.write(['workspaces', 'ws-1'], {
      id: 'ws-1',
      name: 'Sales',
      admin: 'uid-2',
      members: [{ id: 'uid-2' }, { id: UID }],
    });

    const firebaseAdmin = {
      getDatabaseRef: (path: string) => mockFirebase.db.ref(path),
      getStorageBucket: () => mockFirebase.bucket,
      deleteUser: deleteSignIn,
      getUser: (uid: string) => mockFirebase.authService.getUser(uid),
    };
    module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        { provide: FirebaseAdminService, useValue: firebaseAdmin },
        UserService,
        WorkspaceUtilitiesService,
        WorkspaceMembersService,
        WorkspacesService,
      ],
    }).compile();
    users = module.get(UserService);
    workspaces = module.get(WorkspacesService);
    const events = module.get(EventEmitter2);
    orchestrator = new AuthOrchestratorService(
      users,
      {} as any,
      {} as any,
      {} as any,
      new UserProfileService(firebaseAdmin as any, events),
      { deleteShared: removeShared } as any,
      events,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    sweeps = new AccountDeletionSweepService(users, orchestrator);
  });

  afterEach(async () => {
    await module.close();
    jest.restoreAllMocks();
  });

  it('created between the check and the deletion: the workspace is undone, the account goes', async () => {
    let created!: Awaited<ReturnType<typeof createWorkspace>>;
    afterTheCheck(async () => {
      created = await createWorkspace();
    });

    const result = await deleteAccount();

    expect(result.status).toBe(ResStatusEnum.success);
    expect(signInExists()).toBe(false);
    expect(administered()).toEqual([]);
    expect(created.status).toBe(ResStatusEnum.error);
    expect(created.message).toBe(
      'This account is being deleted, so it cannot create a workspace.',
    );
    // Nothing of the new workspace is left, and the other one is as it was.
    expect(Object.keys(mockFirebase.db.dump('workspaces'))).toEqual(['ws-1']);
    expect(mockFirebase.db.dump(`users/${UID}`)).toBeNull();
  });

  it('started before the deletion and written after the account went: the workspace is undone', async () => {
    // The creation has read the account's record; it writes the workspace once the account is gone.
    const { set } = FakeReference.prototype;
    let deletion: ReturnType<typeof deleteAccount> | undefined;
    jest
      .spyOn(FakeReference.prototype, 'set')
      .mockImplementation(async function (this: FakeReference, value: any) {
        if (!deletion && pathOf(this).startsWith('workspaces/')) {
          deletion = deleteAccount();
          await deletion;
        }
        return set.call(this, value);
      });

    const created = await createWorkspace();

    expect((await deletion)?.status).toBe(ResStatusEnum.success);
    expect(signInExists()).toBe(false);
    expect(created.status).toBe(ResStatusEnum.error);
    expect(administered()).toEqual([]);
  });

  it('the record goes while the creation still lists the workspace: the workspace is undone', async () => {
    const error = jest.spyOn(Logger.prototype, 'error');
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    // The SDK cancels a transaction on the list when the same process removes the record above it.
    const cancelled = () => Promise.reject(new Error('set'));
    const { transaction, remove } = FakeReference.prototype;
    let recordRemoved!: () => void;
    const removal = new Promise<void>((resolve) => (recordRemoved = resolve));
    jest
      .spyOn(FakeReference.prototype, 'transaction')
      .mockImplementation(function (this: FakeReference, update) {
        return pathOf(this) === `users/${UID}/workspaceIds`
          ? removal.then(cancelled)
          : transaction.call(this, update);
      });
    jest
      .spyOn(FakeReference.prototype, 'remove')
      .mockImplementation(async function (this: FakeReference) {
        await remove.call(this);
        if (pathOf(this) === `users/${UID}`) recordRemoved();
      });
    let creation!: ReturnType<typeof createWorkspace>;
    afterTheCheck(async () => {
      creation = createWorkspace();
      await settle();
      // Written already, and not listed yet.
      expect(administered()).toEqual(['Mine']);
    });

    expect((await deleteAccount()).status).toBe(ResStatusEnum.success);

    expect((await creation).status).toBe(ResStatusEnum.error);
    expect(signInExists()).toBe(false);
    expect(administered()).toEqual([]);
    // Nothing is left to an operator; only the list could not be written again.
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('created before the check: the account is kept with its workspace, and can create another', async () => {
    expect((await createWorkspace()).status).toBe(ResStatusEnum.success);

    const result = await deleteAccount();

    expect(result.status).toBe(ResStatusEnum.error);
    expect(result.error).toMatchObject({ code: 'workspace_admin' });
    expect(signInExists()).toBe(true);
    expect(administered()).toEqual(['Mine']);
    expect(marks()).toEqual([]);
    expect((await createWorkspace()).status).toBe(ResStatusEnum.success);
  });

  it('is marked from before the check until a day after it ended, then swept', async () => {
    let checking: any[] = [];
    afterTheCheck(async () => {
      checking = marks();
    });

    await deleteAccount();

    expect(checking).toEqual([{ startedAt: NOW }]);
    expect(marks()).toEqual([{ startedAt: NOW, deletedAt: NOW }]);
    now = NOW + ACCOUNT_DELETION_MARK_KEPT_MS;
    expect(await users.deletionStarted(UID)).toBe(true);
    await sweeps.sweep();
    expect(marks()).toHaveLength(1);
    now += 1;
    // No longer counted even before the sweep took it.
    expect(await users.deletionStarted(UID)).toBe(false);
    await sweeps.sweep();
    expect(marks()).toEqual([]);
  });

  it('renews its mark while it runs, so a deletion that takes more than a day still counts', async () => {
    const beats: Array<() => void> = [];
    const setBeat = jest.spyOn(global, 'setInterval').mockImplementation(((
      beat: () => void,
      every: number,
    ) => {
      expect(every).toBe(ACCOUNT_DELETION_MARK_BEAT_MS);
      beats.push(beat);
      return { unref: () => undefined } as unknown as NodeJS.Timeout;
    }) as typeof setInterval);
    let created!: Awaited<ReturnType<typeof createWorkspace>>;
    removeShared.mockImplementation(async () => {
      for (let hour = 1; hour <= 29; hour++) {
        now = NOW + hour * ACCOUNT_DELETION_MARK_BEAT_MS;
        beats.forEach((beat) => beat());
        await settle();
      }
      await sweeps.sweep();
      created = await createWorkspace();
      return null;
    });

    const result = await deleteAccount();

    expect(beats).toHaveLength(1);
    setBeat.mockRestore();
    expect(result.status).toBe(ResStatusEnum.success);
    expect(created.status).toBe(ResStatusEnum.error);
    expect(administered()).toEqual([]);
  });

  it('a mark that was taken while the deletion ran counts again once it ended', async () => {
    removeShared.mockImplementationOnce(async () => {
      // As the sweep does after a whole day of failed renewals.
      await mockFirebase.db.ref(`${ACCOUNT_DELETIONS_PATH}/${UID}`).remove();
      return null;
    });

    await deleteAccount();

    expect(marks()).toEqual([{ startedAt: NOW, deletedAt: NOW }]);
    expect(await users.deletionStarted(UID)).toBe(true);
  });

  describe('when the deletion fails', () => {
    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    it('the check cannot be read: the mark goes, the account can create workspaces', async () => {
      jest
        .spyOn(users, 'workspacesAdministeredBy')
        .mockRejectedValueOnce(new Error('database/unavailable'));

      expect((await deleteAccount()).status).toBe(ResStatusEnum.error);

      expect(signInExists()).toBe(true);
      expect(marks()).toEqual([]);
      expect((await createWorkspace()).status).toBe(ResStatusEnum.success);
    });

    it('the sign-in account could not be deleted: the mark goes, the account can create workspaces', async () => {
      deleteSignIn.mockRejectedValueOnce(new Error('auth/internal-error'));

      expect((await deleteAccount()).status).toBe(ResStatusEnum.error);

      expect(signInExists()).toBe(true);
      expect(marks()).toEqual([]);
      expect((await createWorkspace()).status).toBe(ResStatusEnum.success);
    });

    it('only the answer to deleting the sign-in account got lost: the deletion is finished, the mark stays', async () => {
      deleteSignIn.mockImplementationOnce(async (uid: string) => {
        await mockFirebase.authService.deleteUser(uid);
        throw new Error('auth/internal-error');
      });

      expect((await deleteAccount()).status).toBe(ResStatusEnum.success);

      expect(mockFirebase.db.dump(`users/${UID}`)).toBeNull();
      expect(marks()).toEqual([{ startedAt: NOW, deletedAt: NOW }]);
    });

    it('whether the sign-in account is gone cannot be told: the mark stays, a workspace is undone', async () => {
      deleteSignIn.mockImplementationOnce(async (uid: string) => {
        await mockFirebase.authService.deleteUser(uid);
        throw new Error('app/network-error');
      });
      jest
        .spyOn(mockFirebase.authService, 'getUser')
        .mockRejectedValueOnce(new Error('app/network-error'));

      expect((await deleteAccount()).status).toBe(ResStatusEnum.error);

      // The account's record is still there, so a creation under way gets as far as the mark.
      expect(mockFirebase.db.dump(`users/${UID}`)).not.toBeNull();
      expect(marks()).toEqual([
        { startedAt: NOW, aliveAt: NOW, unfinished: true },
      ]);
      expect((await createWorkspace()).status).toBe(ResStatusEnum.error);
      expect(administered()).toEqual([]);
      // The sweep can tell, and finishes it.
      await sweeps.sweep();
      expect(mockFirebase.db.dump(`users/${UID}`)).toBeNull();
      expect(marks()).toEqual([{ startedAt: NOW, deletedAt: NOW }]);
    });

    it('the mark cannot be written: nothing is checked or deleted', async () => {
      const { set } = FakeReference.prototype;
      jest
        .spyOn(FakeReference.prototype, 'set')
        .mockImplementation(async function (this: FakeReference, value: any) {
          if (pathOf(this).startsWith(ACCOUNT_DELETIONS_PATH)) {
            throw new Error('database/unavailable');
          }
          return set.call(this, value);
        });

      const result = await deleteAccount();

      expect(result.status).toBe(ResStatusEnum.error);
      expect(result.message).toBe(
        'Error while trying to delete user or user files!',
      );
      expect(removeShared).not.toHaveBeenCalled();
      expect(signInExists()).toBe(true);
    });

    it('the shares fail while the sign-in account is still being deleted: the mark stays until that ended', async () => {
      // The shares fail at once; the sign-in account goes only after a workspace was created.
      removeShared.mockRejectedValueOnce(new Error('database/unavailable'));
      let created!: Awaited<ReturnType<typeof createWorkspace>>;
      deleteSignIn.mockImplementationOnce(async (uid: string) => {
        await settle();
        await settle();
        created = await createWorkspace();
        await mockFirebase.authService.deleteUser(uid);
      });

      // The sign-in account goes, so the answer is a success; the sweep deletes the shares.
      expect((await deleteAccount()).status).toBe(ResStatusEnum.success);

      // A workspace must not name the deleted account as its admin.
      expect(signInExists()).toBe(false);
      expect(created.status).toBe(ResStatusEnum.error);
      expect(administered()).toEqual([]);
      expect(marks()).toEqual([
        { startedAt: NOW, aliveAt: NOW, unfinished: true },
      ]);
      await sweeps.sweep();
      expect(removeShared).toHaveBeenCalledTimes(2);
      expect(marks()).toEqual([{ startedAt: NOW, deletedAt: NOW }]);
    });
  });
});
