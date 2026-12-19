/**
 * Deleting an account removes the public links of its own images and videos. The removals are
 * waited for, and one that fails is logged: it is not left to end the process as an unhandled
 * rejection, and it does not keep the others from being removed.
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
  const removeShared = () =>
    new SharedService({ emit: jest.fn() } as any).removeShared('uid-1');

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

  it('logs a removal that fails and removes the others', async () => {
    const { remove } = FakeReference.prototype;
    const failure = new Error('database/unavailable');
    jest
      .spyOn(FakeReference.prototype, 'remove')
      .mockImplementation(async function (this: FakeReference) {
        if (this.key === 'i1') throw failure;
        return remove.call(this);
      });

    await expect(removeShared()).resolves.toBeNull();

    expect(log).toHaveBeenCalledWith(failure);
    expect(mockFirebase.db.dump('sharedVideos')).toEqual({
      v2: { uid: 'uid-2' },
    });
  });
});
