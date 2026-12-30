/**
 * A failed Google Drive call does not log the person's access token, which the error carries in
 * the request it came from.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { google } from 'googleapis';
import { captureLogs } from '../../../test/support/captured-logs';
import { InMemoryDatabase } from '../../../test/support/in-memory-firebase';
import {
  json,
  LocalServer,
  localServer,
} from '../../../test/support/local-server';
import { DriveService } from './drive.service';

const mockDb: { current?: InMemoryDatabase } = {};
jest.mock('firebase-admin', () => ({ database: () => mockDb.current }));

const TOKEN = 'the-access-token-of-the-person';

describe('a failed Google Drive call', () => {
  let server: LocalServer;
  let drives: DriveService;
  let logs: () => string;

  beforeAll(async () => {
    server = await localServer((_request, response) =>
      json(response, 403, { error: { code: 403, message: 'Drive is full' } }),
    );
  });

  afterAll(() => server.close());

  beforeEach(async () => {
    mockDb.current = new InMemoryDatabase();
    await mockDb.current.ref('users/uid-1').set({
      googleAPISCredentials: { email: 'p@example.test' },
    });
    const auth = new google.auth.OAuth2('id', 'secret', 'http://localhost');
    auth.setCredentials({
      access_token: TOKEN,
      expiry_date: Date.now() + 3_600_000,
    });
    const { files } = google.drive({ version: 'v3', auth });
    // Only a call's own `rootUrl` keeps it from going to Google.
    const local = { rootUrl: server.url };
    const create = (params: any) => files.create(params, local);
    drives = new DriveService(new EventEmitter2());
    jest
      .spyOn(drives, 'getDrive')
      .mockResolvedValue({ files: { create } } as any);
    logs = captureLogs();
  });

  afterEach(() => jest.restoreAllMocks());

  it('an upload: answered with the reason, without logging the token', async () => {
    const answer = await drives.driveUploadFile(
      'uid-1',
      JSON.stringify({ name: 'a.png', mimeType: 'image/png' }),
      { buffer: Buffer.from('png') } as any,
      'img1',
      'image',
    );

    expect(answer).toMatchObject({ status: 'error', message: 'Drive is full' });
    expect(logs()).toContain('Drive is full');
    expect(logs()).not.toContain(TOKEN);
  });
});

describe('DriveService.deleteFile', () => {
  let drives: DriveService;
  let deleteMock: jest.Mock;

  beforeEach(async () => {
    mockDb.current = new InMemoryDatabase();
    await mockDb.current.ref('users/uid-1').set({
      googleAPISCredentials: { email: 'p@example.test' },
    });
    deleteMock = jest.fn().mockResolvedValue({});
    drives = new DriveService(new EventEmitter2());
    jest
      .spyOn(drives, 'getDrive')
      .mockResolvedValue({ files: { delete: deleteMock } } as any);
  });

  afterEach(() => jest.restoreAllMocks());

  it('removes the matching user entry by index when drivesData has multiple entries', async () => {
    const otherEntry = { email: 'other@example.test', driveId: 'file-0' };
    const currentEntry = { email: 'p@example.test', driveId: 'file-1' };
    await mockDb.current.ref('users/uid-1/screenshots/img1').set({
      drivesData: [otherEntry, currentEntry],
    });

    const answer = await drives.deleteFile('uid-1', 'img1', 'image');

    expect(deleteMock).toHaveBeenCalledWith({ fileId: 'file-1' });
    expect(answer).toMatchObject({
      status: 'success',
      data: [otherEntry],
    });
    const saved = (
      await mockDb.current.ref('users/uid-1/screenshots/img1').get()
    ).val();
    expect(saved.drivesData).toEqual([otherEntry]);
  });

  it('removes the only entry when drivesData has a single matching entry', async () => {
    const currentEntry = { email: 'p@example.test', driveId: 'file-0' };
    await mockDb.current.ref('users/uid-1/screenshots/img1').set({
      drivesData: [currentEntry],
    });

    const answer = await drives.deleteFile('uid-1', 'img1', 'image');

    expect(deleteMock).toHaveBeenCalledWith({ fileId: 'file-0' });
    expect(answer).toMatchObject({
      status: 'success',
      data: [],
    });
  });

  it('returns an error without calling Drive when drivesData is empty', async () => {
    await mockDb.current.ref('users/uid-1/screenshots/img1').set({
      drivesData: [],
    });

    const answer = await drives.deleteFile('uid-1', 'img1', 'image');

    expect(deleteMock).not.toHaveBeenCalled();
    expect(answer).toMatchObject({ status: 'error' });
  });
});
