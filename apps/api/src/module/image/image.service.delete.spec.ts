/**
 * `ImageService.deleteImage` tells the statistics about a screenshot (`media.deleted`, with the
 * bytes of its file) exactly when that file was deleted: also when its thumbnail or its original
 * cannot be, and once when it is deleted twice at the same time.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  FakeStorageFile,
  InMemoryFirebaseApp,
} from '../../../test/support/in-memory-firebase';
import { EVER_COUNTER_EVENTS } from '../../common/events/ever-counters.events';
import { ImageService } from './image.service';

jest.mock('sharp', () => ({}), { virtual: true });
jest.mock('../editor-websocket-module/editor.gateway', () => ({
  EditorGateway: class {},
}));
jest.mock('../../services/shared/shared.service', () => ({
  SharedService: class {},
}));
jest.mock('../../services/shared/folders.shared.service', () => ({
  FoldersSharedService: class {},
}));

const mockFirebase: { app?: InMemoryFirebaseApp } = {};
jest.mock('firebase-admin', () => ({
  database: () => mockFirebase.app.db,
  storage: () => ({ bucket: () => mockFirebase.app.bucket }),
}));

const FILE = 'users/uid-1/screenshots/a.png';
const ORIGINAL = 'users/uid-1/screenshots/originals/a.png';
const THUMBNAIL = 'users/uid-1/screenshots/thumbnails/a.png';

describe('ImageService.deleteImage', () => {
  let images: ImageService;
  let deleted: unknown[];

  beforeEach(async () => {
    const app = new InMemoryFirebaseApp();
    mockFirebase.app = app;
    await app.db
      .ref('users/uid-1/screenshots/img1')
      .set({ name: 'A', refName: 'a.png' });
    app.bucket.objects.set(FILE, Buffer.alloc(1000, 1));
    app.bucket.objects.set(ORIGINAL, Buffer.alloc(3000, 1));
    app.bucket.objects.set(THUMBNAIL, Buffer.alloc(10, 1));
    const events = new EventEmitter2();
    deleted = [];
    events.on(EVER_COUNTER_EVENTS.mediaDeleted, (event) => deleted.push(event));
    images = new ImageService({} as any, {} as any, events, {} as any);
  });

  afterEach(() => jest.restoreAllMocks());

  const failToDelete = (name: string, failure: Error) => {
    const remove = FakeStorageFile.prototype.delete;
    jest
      .spyOn(FakeStorageFile.prototype, 'delete')
      .mockImplementation(async function (this: FakeStorageFile) {
        if (this.name === name) throw failure;
        return remove.call(this);
      });
  };
  const deleteImage = () => images.deleteImage('uid-1', 'img1', 'a.png');
  const settled = () => new Promise((done) => setImmediate(done));

  it('subtracts the bytes of the screenshot, not those of its other files', async () => {
    await deleteImage();

    expect(deleted).toEqual([{ kind: 'screenshot', bytes: 1000 }]);
    expect(mockFirebase.app.bucket.objects.size).toBe(0);
    expect(mockFirebase.app.db.dump('users/uid-1/screenshots/img1')).toBeNull();
  });

  it.each([
    ['thumbnail', THUMBNAIL],
    ['original', ORIGINAL],
  ])(
    'subtracts them also when the %s cannot be deleted',
    async (_name, path) => {
      const failure = new Error('storage/unavailable');
      failToDelete(path, failure);

      await expect(deleteImage()).rejects.toBe(failure);
      await settled();

      expect(deleted).toEqual([{ kind: 'screenshot', bytes: 1000 }]);
      expect(mockFirebase.app.bucket.objects.has(FILE)).toBe(false);
    },
  );

  it('subtracts them also when there never was a thumbnail or an original', async () => {
    mockFirebase.app.bucket.objects.delete(THUMBNAIL);
    mockFirebase.app.bucket.objects.delete(ORIGINAL);

    await expect(deleteImage()).rejects.toMatchObject({ code: 404 });
    await settled();

    expect(deleted).toEqual([{ kind: 'screenshot', bytes: 1000 }]);
  });

  it('subtracts nothing while the file of the screenshot is still stored', async () => {
    const failure = new Error('storage/unavailable');
    failToDelete(FILE, failure);

    await expect(deleteImage()).rejects.toBe(failure);
    await settled();

    expect(deleted).toEqual([]);
    expect(mockFirebase.app.bucket.objects.has(FILE)).toBe(true);
  });

  it('subtracts them once when the screenshot is deleted twice at the same time', async () => {
    await Promise.allSettled([deleteImage(), deleteImage()]);
    await settled();

    expect(deleted).toEqual([{ kind: 'screenshot', bytes: 1000 }]);
  });
});
