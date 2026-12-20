/**
 * Signing in logs neither a token nor a password, also when Firebase refuses it: the error of the
 * REST call carries the request, and with it the password or the token.
 */
import axios from 'axios';
import { HttpService } from 'nestjs-http-promise';
import { captureLogs } from '../../../../test/support/captured-logs';
import {
  json,
  LocalServer,
  localServer,
} from '../../../../test/support/local-server';
import { FirebaseAuthService } from '../../firebase/services/firebase-auth.service';
import { FirebaseRestService } from '../../firebase/services/firebase-rest.service';
import { AuthenticationService } from './authentication.service';
import { EmailService } from './email.service';
import { GoogleAuthService } from './google-auth.service';

const TOKEN = 'the-id-token-of-the-person';
const PASSWORD = 'the-password-of-the-person';

describe('what signing in logs', () => {
  let server: LocalServer;
  let firebaseAuth: FirebaseAuthService;
  let logs: () => string;

  beforeAll(async () => {
    server = await localServer((request, response) =>
      request.url.includes('createAuthUri')
        ? json(response, 200, { signinMethods: ['password'] })
        : json(response, 400, { error: { code: 400, message: 'REFUSED' } }),
    );
    const config: any = { get: () => server.url, getOrThrow: () => server.url };
    firebaseAuth = new FirebaseAuthService(
      new FirebaseRestService(new HttpService(axios as any), config),
      {} as any,
      config,
    );
  });

  afterAll(() => server.close());

  beforeEach(() => {
    logs = captureLogs();
  });

  afterEach(() => jest.restoreAllMocks());

  it('the first sign-in with Google does not log the Google ID token', async () => {
    const user = { uid: 'uid-1', email: 'p@example.test', metadata: {} };
    const users: any = {
      getUserById: jest.fn().mockRejectedValue(new Error('not found')),
      createUser: jest.fn().mockResolvedValue(user),
      addUserToDb: jest.fn().mockResolvedValue(undefined),
      generateCustomToken: jest.fn().mockResolvedValue('custom'),
    };
    const database = {
      ref: () => ({ get: async () => ({ val: () => ({ email: 'p' }) }) }),
    };
    const google = new GoogleAuthService(
      { getDatabase: () => database } as any,
      {
        exchangeGoogleIdTokenWithFirebase: async () => ({
          success: true,
          data: { localId: 'uid-1', email: 'p@example.test', expiresIn: '1' },
        }),
      } as any,
      users,
      { emit: jest.fn() } as any,
    );

    const answer = await google.processGoogleLogin(TOKEN);

    expect(answer.status).toBe('success');
    expect(users.createUser).toHaveBeenCalledTimes(1);
    expect(logs()).toContain('Creating new user');
    expect(logs()).not.toContain(TOKEN);
  });

  it('a refused sign-in with Google does not log the Google ID token', async () => {
    const google = new GoogleAuthService(
      {} as any,
      firebaseAuth,
      {} as any,
      { emit: jest.fn() } as any,
    );

    const answer = await google.processGoogleLogin(TOKEN);

    expect(answer.status).toBe('error');
    expect(logs()).toContain('Google login failed');
    expect(logs()).not.toContain(TOKEN);
  });

  it('a refused password is neither logged nor answered', async () => {
    const authentication = new AuthenticationService(
      firebaseAuth,
      {} as any,
      {} as any,
      { emit: jest.fn() } as any,
      {} as any,
    );

    const answer = await authentication.login({
      email: 'p@example.test',
      password: PASSWORD,
    } as any);

    expect(answer.status).toBe('error');
    expect(logs()).toContain('Authentication error');
    expect(logs()).not.toContain(PASSWORD);
    expect(JSON.stringify(answer)).not.toContain(PASSWORD);
  });

  it('a verification e-mail that cannot be sent does not log the ID token', async () => {
    const email = new EmailService({} as any, firebaseAuth, {} as any);

    const answer = await email.sendEmailVerification(TOKEN);

    expect(answer.status).toBe('error');
    expect(logs()).toContain('Failed to send verification email');
    expect(logs()).not.toContain(TOKEN);
  });
});
