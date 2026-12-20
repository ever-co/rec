/**
 * A Mux call without an answer throws the HTTP client's own error, which carries the API's Mux
 * secret (the request's basic authentication). No log line holds it.
 */
import { captureLogs } from '../../../../test/support/captured-logs';
import {
  LocalServer,
  localServer,
} from '../../../../test/support/local-server';
import { VideoServicesEnum } from '../../../enums/StreamingServicesEnums';
import { StreamServiceService } from '../streamService.service';
import { MuxService } from './mux.service';

jest.mock('src/services/utils/uploadVideoToBucket', () => ({}));
jest.mock('firebase-admin', () => ({
  database: () => ({
    ref: () => ({
      get: async () => ({ val: () => ({ downloadStatus: 'preparing' }) }),
    }),
  }),
}));

const SECRET = 'the-mux-secret';

describe('MuxService', () => {
  let silent: LocalServer;
  let mux: MuxService;
  let logs: () => string;

  beforeAll(async () => {
    silent = await localServer((request) => request.socket.destroy());
  });

  afterAll(() => silent.close());

  beforeEach(() => {
    logs = captureLogs();
    mux = new MuxService({ get: () => SECRET } as any);
    // Its resources (Assets, Uploads) all send with this one.
    (mux as any).Video.http.defaults.baseURL = silent.url;
  });

  afterEach(() => jest.restoreAllMocks());

  it.each<[string, (service: MuxService) => Promise<unknown>]>([
    ['getDirectUpload', (service) => service.getDirectUpload('uid')],
    ['getUploadedAsset', (service) => service.getUploadedAsset('u')],
    [
      'getPlaybackStatus',
      (service) => service.getPlaybackStatus('uid', 'v', 'a', undefined),
    ],
    [
      'getDownloadStatus',
      (service) => service.getDownloadStatus('uid', 'v', 'a'),
    ],
    ['getStreamLinks', (service) => service.getStreamLinks('a')],
    ['getDownloadUrl', (service) => service.getDownloadUrl('a')],
    ['copyAsset', (service) => service.copyAsset('a')],
    [
      'the owner check of an upload',
      (service) =>
        new StreamServiceService(service, {} as any)
          .assertAssetOwnedBy('uid', 'asset', VideoServicesEnum.MUX)
          .catch(() => undefined),
    ],
  ])('%s that fails does not log the secret', async (_name, call) => {
    await call(mux);

    expect(logs()).toContain('socket hang up');
    expect(logs()).not.toContain(SECRET);
  });
});
