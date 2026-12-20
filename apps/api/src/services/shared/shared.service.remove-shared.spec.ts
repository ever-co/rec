/**
 * Deleting an account removes the public links of its own images and videos. The removals are
 * waited for, and one that fails does not keep the others from being removed. The deletion is told
 * about it (`deleteShared`), so it can be tried again; `removeShared` only logs it.
 */
import {
  FakeReference,
  InMemoryFirebaseApp,
} from '../../../test/support/in-memory-firebase';
import { SharedService } from './shared.service';

let mockFirebase: InMemoryFirebaseApp;

jest.mock('firebase-admin', () => ({
  ...jest.requireActual('firebase-admin'),
  database: () => mockFirebase.database(),
}));

describe('SharedService.removeShared', () => {
  let log: jest.SpyInstance;
  const service = () => new SharedService({ emit: jest.fn() } as any);
  const removeShared = () => service().removeShared('uid-1');

  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockFirebase = new InMemoryFirebaseApp();
    mockFirebase.db.write(['shared'], {
      i1: { uid: 'uid-1' },
      i2: { uid: 'uid-2' },
    });
    mockFirebase.db.write(['sharedVideos'], {
      v1: { uid: 'uid-1' },
      v2: { uid: 'uid-2' },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('has removed the links of the account, and only those, once it answers', async () => {
    const { remove } = FakeReference.prototype;
    jest
      .spyOn(FakeReference.prototype, 'remove')
      .mockImplementation(async function (this: FakeReference) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return remove.call(this);
      });

    await removeShared();

    expect(mockFirebase.db.dump('shared')).toEqual({ i2: { uid: 'uid-2' } });
    expect(mockFirebase.db.dump('sharedVideos')).toEqual({
      v2: { uid: 'uid-2' },
    });
  });

  it('removes the videos when no image is shared', async () => {
    mockFirebase.db.write(['shared'], null);

    await removeShared();

    expect(mockFirebase.db.dump('sharedVideos')).toEqual({
      v2: { uid: 'uid-2' },
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('a removal that fails: the others are removed, then it is thrown, or logged by removeShared', async () => {
    const { remove } = FakeReference.prototype;
    const failure = new Error('database/unavailable');
    jest
      .spyOn(FakeReference.prototype, 'remove')
      .mockImplementation(async function (this: FakeReference) {
        if (this.key === 'i1') throw failure;
        return remove.call(this);
      });

    await expect(service().deleteShared('uid-1')).rejects.toBe(failure);

    expect(mockFirebase.db.dump('sharedVideos')).toEqual({
      v2: { uid: 'uid-2' },
    });
    await expect(removeShared()).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith(failure);
  });
});
