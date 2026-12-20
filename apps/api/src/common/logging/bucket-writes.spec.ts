/**
 * Cloud Storage sends a file as a resumable upload. When the server refuses to start it, the error
 * carries the request with the API's own access token. The errors of these writes are logged with
 * `console` and some are answered to the client, so each write must reject without the request.
 *
 * The library, its sign-in header and its errors are the real ones. Only the host is replaced, by a
 * server on this machine that refuses every upload.
 */
import * as admin from 'firebase-admin';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { FirebaseStorageStrategy } from '../media/strategies/firebase-storage.strategy';
import { UserProfileService } from '../../module/auth/services/user-profile.service';
import { ImageService } from '../../module/image/image.service';
import { VideoChapterService } from '../../module/video/services/chapter.service';
import { VideoService } from '../../module/video/video.service';
import { WorkspaceFilesService } from '../../module/workspace/services/files.service';
import { WorkspaceUtilitiesService } from '../../module/workspace/services/utilities.service';
import { uploadImageInBucket } from '../../services/utils/uploadImageToBucket';
import { uploadVideoToBucket } from '../../services/utils/uploadVideoToBucket';
import { captureLogs } from '../../../test/support/captured-logs';
import {
  json,
  localServer,
  LocalServer,
} from '../../../test/support/local-server';

// Its native part is not installed in CI. The thumbnails keep the bytes of the image.
jest.mock('sharp', () => ({
  __esModule: true,
  default: (image: Buffer) => ({
    resize: () => ({ toBuffer: async () => image }),
  }),
}));

const TOKEN = 'storage-access-token';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const FILE = { buffer: PNG, mimetype: 'image/jpeg' } as Express.Multer.File;

/** The service without its constructor: these methods only use the bucket. */
const bare = <T>(service: { prototype: T }, own: object = {}): T =>
  Object.assign(Object.create(service.prototype as object), own);

describe('a bucket write that Cloud Storage refuses', () => {
  let refusing: LocalServer;
  let tokensSent: string[];
  let directory: string;
  let videoPath: string;

  beforeAll(async () => {
    refusing = await localServer((request, response) => {
      tokensSent.push(request.headers.authorization);
      json(response, 403, { error: { code: 403, message: 'denied' } });
    });
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: 'rec-test',
        clientEmail: 'api@rec-test.iam.gserviceaccount.com',
        privateKey,
      }),
      storageBucket: 'rec-test.appspot.com',
    });

    // Signed in already, and every upload goes to the local server.
    const storage: any = admin.storage().bucket().storage;
    const auth = storage.authClient;
    const client = auth.fromJSON({
      type: 'service_account',
      client_email: 'api@rec-test.iam.gserviceaccount.com',
      private_key: privateKey,
    });
    client.setCredentials({
      access_token: TOKEN,
      expiry_date: Date.now() + 3_600_000,
    });
    const send = client.transporter.request.bind(client.transporter);
    client.transporter.request = (options: any) => {
      const { pathname, search } = new URL(options.url);
      return send({ ...options, url: refusing.url + pathname + search });
    };
    auth.cachedCredential = client;
    // Any other request (a small `bucket.upload`, a listing) would go to the real service.
    storage.makeAuthenticatedRequest = (_request: unknown, done: any) =>
      (done.onAuthenticated ?? done)(new Error('This test stays local'));
  });

  beforeEach(() => {
    tokensSent = [];
    directory = mkdtempSync(join(tmpdir(), 'rec-bucket-writes-'));
    videoPath = join(directory, 'video.mp4');
    // `bucket.upload` sends a file as a resumable upload from 5 MB on.
    writeFileSync(videoPath, Buffer.alloc(5_000_001));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  afterAll(async () => {
    await admin.app().delete();
    await refusing.close();
  });

  /** The bucket as `FirebaseAdminService` hands it out. */
  const firebaseAdmin = { getStorageBucket: () => admin.storage().bucket() };

  it.each<[string, () => Promise<unknown>]>([
    [
      'uploadVideoToBucket',
      () =>
        uploadVideoToBucket({
          uid: 'uid-1',
          fullFilepath: videoPath,
          fullFilename: 'video.mp4',
          itemTypePath: 'videos',
        }),
    ],
    ['uploadImageInBucket', () => uploadImageInBucket(FILE, 'users/uid-1/a')],
    [
      'FirebaseStorageStrategy.upload',
      () =>
        new FirebaseStorageStrategy(firebaseAdmin as any).upload({
          uid: 'uid-1',
          filename: 'a.jpg',
          itemType: 'screenshots' as any,
          buffer: PNG,
        }),
    ],
    [
      'UserProfileService.uploadAvatar',
      () =>
        new UserProfileService(firebaseAdmin as any, {} as any).uploadAvatar(
          'uid-1',
          FILE,
        ),
    ],
    [
      'ImageService.updateOriginalImageFromBucket',
      () =>
        bare(ImageService).updateOriginalImageFromBucket(
          'uid-1',
          'a.jpg',
          FILE,
        ),
    ],
    [
      'ImageService.uploadImageInBucket',
      () => bare(ImageService).uploadImageInBucket(FILE, 'uid-1', 'a.jpg'),
    ],
    [
      'ImageService.updateImage',
      () => bare(ImageService).updateImage('uid-1', FILE, 'a.jpg', ''),
    ],
    [
      'VideoService.updateVideo',
      () =>
        bare(VideoService).updateVideo(
          'uid-1',
          { path: videoPath } as Express.Multer.File,
          'video.mp4',
        ),
    ],
    [
      'VideoService.setPoster',
      () =>
        bare(VideoService, {
          assertOwnVideoExists: async () => undefined,
        }).setPoster('uid-1', FILE, {
          fullFileName: 'a.jpg',
          videoId: '-NabcdefghijklmnopqR',
        }),
    ],
    [
      'VideoChapterService.saveChapters',
      () => {
        jest.spyOn(admin, 'database').mockReturnValue({
          ref: () => ({ update: async () => undefined }),
        } as any);
        return bare(VideoChapterService, {
          checkIfVideoExists: async () => undefined,
        }).saveChapters(
          'uid-1',
          'video-1',
          [],
          [{ id: 'chapter-1' } as any],
          [FILE],
        );
      },
    ],
    [
      'WorkspaceFilesService.updateImage',
      () =>
        bare(WorkspaceFilesService).updateImage(
          'workspace-1',
          FILE,
          'a.jpg',
          '',
        ),
    ],
    [
      'WorkspaceUtilitiesService.uploadImageInBucket',
      () =>
        bare(WorkspaceUtilitiesService).uploadImageInBucket(
          FILE,
          'workspace-1',
          'a.jpg',
        ),
    ],
  ])(
    '%s neither logs, answers nor throws the access token',
    async (_, write) => {
      const logs = captureLogs();

      const outcome = await write().catch((error: unknown) => error);
      // Deep enough for anything that a log or an answer would hold.
      const printed = inspect(outcome, { depth: 10 });

      expect(tokensSent).toContain(`Bearer ${TOKEN}`);
      expect(logs() + printed).toContain('denied');
      expect(logs()).not.toContain(TOKEN);
      expect(printed).not.toContain(TOKEN);
    },
  );
});
