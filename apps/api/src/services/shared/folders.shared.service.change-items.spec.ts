/**
 * The item count of a personal folder changes through PATCH /image/folder/:folderId/items and its
 * video twin: the server adds the change in a transaction, so overlapping changes keep each other
 * and the other fields of the folder are not rewritten from a client's copy.
 */
import { FoldersSharedService } from './folders.shared.service';
import { createFakeRealtimeDb } from './fake-realtime-db';
import { ItemType } from '../../interfaces/_types';
import { ResStatusEnum } from '../../enums/ResStatusEnum';

const mockDb = createFakeRealtimeDb();
// Set by a test: the errors the next transactions end with, without applying their change.
let mockTransactionErrors: string[] = [];
jest.mock('firebase-admin', () => ({
  database: () => ({
    ref: (path: string) => {
      const ref = mockDb.admin.database().ref(path);
      return {
        ...ref,
        transaction: async (update: (current: any) => any) => {
          const message = mockTransactionErrors.shift();
          if (message) throw new Error(message);
          return ref.transaction(update);
        },
      };
    },
  }),
}));

const uid = 'uid-owner';

describe.each<[ItemType, string]>([
  ['image', 'folders'],
  ['video', 'videoFolders'],
])('FoldersSharedService.changeFolderItems (%s)', (itemType, foldersKey) => {
  let service: FoldersSharedService;
  const stored = () => mockDb.data.users[uid][foldersKey];
  const change = (folderId: string, by: any) =>
    service.changeFolderItems(uid, folderId, by, itemType);

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    service = new FoldersSharedService();
    mockDb.writes = [];
    mockDb.staleReads = {};
    mockTransactionErrors = [];
    mockDb.data = {
      users: {
        [uid]: {
          [foldersKey]: {
            A: { name: 'A', color: '#fff', parentId: false, items: 3 },
            B: { name: 'B', color: '#000', parentId: false, items: 7 },
          },
        },
      },
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('adds the change and returns the new count', async () => {
    const res = await change('A', 2);

    expect(res.status).toBe(ResStatusEnum.success);
    expect(res.data).toEqual({ id: 'A', items: 5 });
    expect(stored().A).toMatchObject({ name: 'A', color: '#fff', items: 5 });
    expect(stored().B.items).toBe(7);
  });

  it('keeps every one of 20 changes sent at the same time', async () => {
    await Promise.all(Array.from({ length: 20 }, () => change('A', 1)));

    expect(stored().A.items).toBe(23);
  });

  it('counts from the server value when the first guess was empty or old', async () => {
    mockDb.staleReads[`users/${uid}/${foldersKey}/A`] = [
      null,
      { name: 'old name', items: 1 },
    ];

    const res = await change('A', -1);

    expect(res.data).toEqual({ id: 'A', items: 2 });
    expect(stored().A.name).toBe('A');
  });

  it('sends the change again, once, when a rename of the folder cancelled it', async () => {
    mockTransactionErrors = ['set', 'set'];

    const res = await change('A', 1);

    expect(res.data).toEqual({ id: 'A', items: 4 });
    expect(stored().A.items).toBe(4);
  });

  it('gives up when it is cancelled every time', async () => {
    mockTransactionErrors = Array(50).fill('set');

    const res = await change('A', 1);

    expect(res.status).toBe(ResStatusEnum.error);
    expect(mockTransactionErrors.length).toBeGreaterThan(0);
    expect(mockDb.writes).toEqual([]);
  });

  it('does not send the change again after an error that may have come after it was applied', async () => {
    mockTransactionErrors = ['disconnect'];

    const res = await change('A', 1);

    expect(res.status).toBe(ResStatusEnum.error);
    expect(mockDb.writes).toEqual([]);
  });

  it('does not go below zero', async () => {
    const res = await change('A', -10);

    expect(res.data).toEqual({ id: 'A', items: 0 });
  });

  it('creates nothing for a folder that is not stored', async () => {
    const res = await change('deleted-in-another-tab', 1);

    expect(res.status).toBe(ResStatusEnum.error);
    expect(Object.keys(stored()).sort()).toEqual(['A', 'B']);
    expect(mockDb.writes).toEqual([]);
  });

  it.each([undefined, null, '1', 1.5, NaN])(
    'refuses %p as a change',
    async (by) => {
      const res = await change('A', by);

      expect(res.status).toBe(ResStatusEnum.error);
      expect(mockDb.writes).toEqual([]);
    },
  );
});
