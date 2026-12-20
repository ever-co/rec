/**
 * An error of an HTTP client carries the request that failed, with its token, password or secret.
 * Every client the API logs the errors of is the real one here, against a server on this machine:
 * the first check of each case shows that the error does print its secret when nothing is done.
 */
import { Logger } from '@nestjs/common';
import Mux from '@mux/mux-node';
import { WebClient } from '@slack/web-api';
import axios from 'axios';
import { google } from 'googleapis';
import { inspect } from 'node:util';
import { HttpService } from 'nestjs-http-promise';
import { captureLogs } from '../../../test/support/captured-logs';
import {
  json,
  LocalServer,
  localServer,
} from '../../../test/support/local-server';
import { FirebaseRestService } from '../../module/firebase/services/firebase-rest.service';
import { GauzyRestService } from '../../module/gauzy/services/gauzy-rest.service';
import { AppLogger } from './app-logger';
import { withoutRequest } from './without-request';

const SECRET = 'only-for-the-server';

const failureOf = async (call: Promise<unknown>): Promise<any> => {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('The call was expected to fail');
};

describe('errors of HTTP clients', () => {
  let refusing: LocalServer;
  let silent: LocalServer;

  beforeAll(async () => {
    refusing = await localServer((_request, response) =>
      json(response, 400, { error: { code: 400, message: 'REFUSED' } }),
    );
    silent = await localServer((request) => request.socket.destroy());
  });

  afterAll(async () => {
    await Promise.all([refusing.close(), silent.close()]);
  });

  afterEach(() => jest.restoreAllMocks());

  const printed = (error: unknown) =>
    `${inspect(error, { depth: 10 })} ${JSON.stringify(error)}`;

  const clients: Array<[string, () => Promise<unknown>]> = [
    [
      'axios, the request body',
      () => axios.post(refusing.url, { password: SECRET }),
    ],
    [
      'axios, the headers of a request without an answer',
      () =>
        axios.get(silent.url, {
          headers: { Authorization: `Bearer ${SECRET}` },
        }),
    ],
    [
      'Google Drive',
      () => {
        const auth = new google.auth.OAuth2('id', 'secret', 'http://localhost');
        auth.setCredentials({
          access_token: SECRET,
          expiry_date: Date.now() + 3_600_000,
        });
        return google
          .drive({ version: 'v3', auth })
          .files.delete({ fileId: 'f' }, { rootUrl: refusing.url });
      },
    ],
    [
      'Slack',
      () =>
        new WebClient(SECRET, {
          slackApiUrl: `${silent.url}/`,
          retryConfig: { retries: 0 },
          logger: undefined,
        }).conversations.list(),
    ],
    [
      'Mux',
      () =>
        new Mux('id', SECRET, { baseUrl: silent.url }).Video.Assets.get('a'),
    ],
  ];

  it.each(clients)('%s: gone, the rest stays', async (_name, call) => {
    captureLogs(); // Slack's client also warns about the failed request
    const error = await failureOf(call());
    const { message, code, stack } = error;
    const status = error.response?.status;
    expect(printed(error)).toContain(SECRET);

    expect(withoutRequest(error)).toBe(error);

    expect(printed(error)).not.toContain(SECRET);
    expect(error).toMatchObject({ message, stack });
    expect(error.code).toBe(code);
    expect(error.response?.status).toBe(status);
  });

  it('leaves anything that is not an error of an HTTP client as it is', () => {
    for (const value of [undefined, null, 'text', 5]) {
      expect(withoutRequest(value)).toBe(value);
    }
    const error = Object.assign(new Error('refused'), { code: 'x' });
    expect(withoutRequest(error)).toBe(error);
    expect(error).toMatchObject({ message: 'refused', code: 'x' });
  });

  it("Nest's logger prints an error, or a list of them, without the request", async () => {
    const error = () =>
      failureOf(axios.post(refusing.url, { password: SECRET }));
    const [first, second] = [await error(), await error()];
    const logs = captureLogs();
    const logger = new AppLogger();

    logger.error(first); // as Nest logs an exception that nothing caught
    logger.error('Left over', [second], 'Deletion');
    logger.log({ config: 'kept' });

    expect(logs()).toContain('Request failed with status code 400');
    expect(logs()).toContain('Left over');
    expect(logs()).toContain('kept');
    expect(logs()).not.toContain(SECRET);
  });

  describe.each([
    ['Firebase', FirebaseRestService],
    ['Gauzy', GauzyRestService],
  ])('the %s REST service', (_name, Service) => {
    it.each(['post', 'put', 'patch', 'get', 'delete'] as const)(
      '%s rejects without the request, with the same message and status',
      async (method) => {
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const config = { get: () => refusing.url };
        const instance = axios.create({
          headers: { common: { Authorization: SECRET } },
        });
        const rest: any = new Service(
          new HttpService(instance as any),
          config as any,
        );

        const error = await failureOf(rest[method]('path', {}));

        expect(printed(error)).not.toContain(SECRET);
        expect(error.message).toBe('Request failed with status code 400');
        expect(error.response).toMatchObject({
          status: 400,
          data: { error: { message: 'REFUSED' } },
        });
      },
    );
  });
});
