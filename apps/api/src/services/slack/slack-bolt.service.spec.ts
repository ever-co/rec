/**
 * Neither connecting Slack nor a failed Slack call logs the app's client secret, the sign-in code
 * or a token, and the channel list holds every page of channels. Slack's own client runs, against a
 * server on this machine.
 */
import { captureLogs } from '../../../test/support/captured-logs';
import {
  json,
  LocalServer,
  localServer,
} from '../../../test/support/local-server';
import { SlackBoltService } from './slack-bolt.service';

const CLIENT_SECRET = 'client-secret-of-the-app';
const CODE = 'code-of-the-sign-in';
const TOKEN = 'token-of-the-person';

describe('SlackBoltService', () => {
  let granting: LocalServer;
  let silent: LocalServer;
  let logs: () => string;

  beforeAll(async () => {
    granting = await localServer((_request, response) =>
      json(response, 200, { ok: true, access_token: TOKEN }),
    );
    silent = await localServer((request) => request.socket.destroy());
  });

  afterAll(async () => {
    await Promise.all([granting.close(), silent.close()]);
  });

  beforeEach(() => {
    logs = captureLogs();
  });

  afterEach(() => jest.restoreAllMocks());

  /** The service, with its Slack client calling `server`, once. */
  const serviceOn = (server: LocalServer): SlackBoltService => {
    const settings: Record<string, string> = {
      SLACK_CLIENT_ID: 'client-id',
      SLACK_CLIENT_SECRET: CLIENT_SECRET,
      SLACK_SIGNING_SECRET: 'signing',
      API_BASE_URL: 'http://localhost',
    };
    const service = new SlackBoltService(
      { get: (name: string) => settings[name] } as any,
      {} as any,
    );
    const { client } = (service as any).boltApp;
    client.axios.defaults.baseURL = `${server.url}/`;
    client.retryConfig = { retries: 0 };
    return service;
  };

  const expectNoSecret = (text: string) => {
    for (const secret of [CLIENT_SECRET, CODE, TOKEN]) {
      expect(text).not.toContain(secret);
    }
  };

  it('connecting logs no secret, code or token', async () => {
    const result = await serviceOn(granting).slackAuthorizeToken(CODE);

    expect(result).toMatchObject({ ok: true, access_token: TOKEN });
    expectNoSecret(logs());
  });

  it('a message that cannot be sent does not log the token', async () => {
    const answer = await serviceOn(silent).slackPostMessage(
      TOKEN,
      'channel',
      'text',
      [],
    );

    expect(answer.status).toBe('error');
    expect(logs()).toContain('A request error occurred');
    expectNoSecret(logs());
  });

  it('disconnecting that fails answers without the client secret and the token', async () => {
    const answer = await serviceOn(silent).slackDisconnectUser(TOKEN);

    expect(answer).toMatchObject({ code: 'slack_webapi_request_error' });
    expectNoSecret(JSON.stringify(answer) + logs());
  });

  it('lists the people and the channels of every page, without the archived ones', async () => {
    const channels = Array.from({ length: 450 }, (_, i) => ({
      id: `C${i}`,
      name: `channel-${i}`,
      is_archived: i % 50 === 0,
    }));
    const limits = [];
    // Like Slack: 100 to a page by default, and archived channels taken out of the page afterwards.
    const slack = await localServer((request, response, body) => {
      if (request.url === '/users.list') {
        const members = [{ id: 'U1', profile: { display_name: 'Ann' } }];
        return json(response, 200, { ok: true, members });
      }
      const query = new URLSearchParams(body);
      limits.push(query.get('limit'));
      const start = Number(query.get('cursor') || 0);
      const end = start + Number(query.get('limit') || 100);
      json(response, 200, {
        ok: true,
        channels: channels
          .slice(start, end)
          .filter(
            (channel) =>
              !(
                channel.is_archived && query.get('exclude_archived') === 'true'
              ),
          ),
        response_metadata: {
          next_cursor: end < channels.length ? String(end) : '',
        },
      });
    });

    try {
      const list = await serviceOn(slack).slackChannelList(TOKEN);

      expect(list).toEqual([
        { id: 'U1', name: 'Ann' },
        ...channels
          .filter((channel) => !channel.is_archived)
          .map(({ id, name }) => ({ id, name })),
      ]);
      expect(limits).toEqual(['200', '200', '200']);
    } finally {
      await slack.close();
    }
  });

  it('stops at a page of channels whose next cursor is null', async () => {
    let asked = 0;
    const slack = await localServer((request, response) => {
      if (request.url === '/users.list') {
        return json(response, 200, { ok: true, members: [] });
      }
      asked += 1;
      if (asked > 1) {
        return json(response, 200, { ok: false, error: 'asked_again' });
      }
      json(response, 200, {
        ok: true,
        channels: [{ id: 'C1', name: 'general' }],
        response_metadata: { next_cursor: null },
      });
    });

    try {
      const list = await serviceOn(slack).slackChannelList(TOKEN);

      expect(list).toEqual([{ id: 'C1', name: 'general' }]);
    } finally {
      await slack.close();
    }
  });
});
