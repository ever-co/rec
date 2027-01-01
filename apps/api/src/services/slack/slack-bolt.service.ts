import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { App, LogLevel } from '@slack/bolt';
import type { ConversationsListResponse } from '@slack/web-api';
import { ResStatusEnum } from 'src/enums/ResStatusEnum';
import { withoutRequest } from '../../common/logging/without-request';
import { OAuthStateService } from '../shared/oauth-state.service';

@Injectable()
export class SlackBoltService {
  private clientSecrete: string;
  private clientId: string;
  private baseURL: string;
  private oauthRedirect: string;
  private signingSecrete: string;
  private redirectUriPath: string = '/api/v1/slack/installation';
  private boltApp: App;

  constructor(
    private readonly configService: ConfigService,
    private readonly oauthStateService: OAuthStateService,
  ) {
    this.clientId = this.configService.get<string>('SLACK_CLIENT_ID');
    this.clientSecrete = this.configService.get<string>('SLACK_CLIENT_SECRET');
    this.baseURL = this.configService.get<string>('API_BASE_URL');
    this.signingSecrete = this.configService.get<string>(
      'SLACK_SIGNING_SECRET',
    );
    this.oauthRedirect = `${this.baseURL}${this.redirectUriPath}`;

    if (this.clientId && this.clientSecrete) {
      this.boltApp = new App({
        // Not DEBUG: that logs each request and answer of the Slack client, and with them the app's
        // client secret, the sign-in code and the tokens a user grants.
        logLevel: LogLevel.INFO,
        signingSecret: this.signingSecrete,
        clientId: this.clientId,
        clientSecret: this.clientSecrete,
        stateSecret: 'Rec',
        redirectUri: `${this.baseURL}${this.redirectUriPath}`,
        installerOptions: {
          redirectUriPath: `${this.redirectUriPath}`,
        },
      });
    } else {
      console.log('Slack Client ID or Secret not set');
    }
  }

  public async slackLoginUrl(uid: string, binding: string) {
    const state = await this.oauthStateService.issue(uid, 'slack', binding);
    const sharableURL = `https://slack.com/oauth/v2/authorize?client_id=${this.clientId}&scope=channels:read,commands,groups:read,mpim:read,im:read&user_scope=channels:read,chat:write,users:read&redirect_uri=${this.oauthRedirect}&state=${state}&type=web`;

    return sharableURL;
  }

  public async slackChannelList(token: string) {
    let result = [];
    let members = [];
    const channels = [];
    if (token) {
      // One call answers with a page of the channels: 100, unless a limit is given. Archived ones
      // are left out, as they take no messages.
      const pages = this.boltApp.client.paginate('conversations.list', {
        token,
        limit: 200,
        exclude_archived: true,
      }) as AsyncIterable<ConversationsListResponse>;
      for await (const page of pages) {
        for (const item of page.channels || []) {
          channels.push({
            id: item.id,
            name: item.name || null,
          });
        }
        // Slack may end the list with a null cursor, for which `paginate` asks for the first page
        // again.
        if (!page.response_metadata?.next_cursor) {
          break;
        }
      }
      const users = await this.boltApp.client.users.list({ token });

      if (users && users.members && users.members.length) {
        members = users.members
          .map((item) => {
            return !item.deleted
              ? {
                  id: item.id,
                  name: item.profile?.display_name || item.profile?.real_name,
                }
              : null;
          })
          .filter((x) => x);
      }

      result = members.concat(channels);
    }

    return result;
  }

  /**
   * @internal
   */
  public async slackPostMessage(
    token: string,
    channel: string,
    text,
    blocks: any,
  ) {
    try {
      const result = await this.boltApp.client.chat.postMessage({
        channel,
        attachments: [{ blocks: [...blocks] }],
        token,
      });
      return {
        status: ResStatusEnum.success,
        message: 'Message post successfully',
        data: result,
      };
    } catch (error) {
      console.log(withoutRequest(error));
      return {
        status: ResStatusEnum.error,
        message: 'You do not have permission to send messages in this channel.',
        error: error.code || null,
        data: null,
      };
    }
  }

  /**
   * @internal
   */
  public async slackAuthorizeToken(code: string) {
    if (this.clientId && this.clientSecrete) {
      try {
        const result = await this.boltApp.client.oauth.v2.access({
          client_id: this.clientId,
          client_secret: this.clientSecrete,
          code,
          redirect_uri: this.oauthRedirect,
        });
        return result;
      } catch (error) {
        throw new BadRequestException(error.code);
      }
    } else {
      throw new BadRequestException(
        'Slack ClientId or ClientSecret not set correctly',
      );
    }
  }

  public async slackDisconnectUser(token: string) {
    try {
      const result = await this.boltApp.client.apps.uninstall({
        client_id: this.clientId,
        client_secret: this.clientSecrete,
        token,
      });
      return { data: result };
    } catch (error) {
      // The caller answers the request with it.
      return withoutRequest(error);
    }
  }
}
