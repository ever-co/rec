import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { TermsNoticeService } from '../terms/terms-notice.service';
import { AuthGuard } from './guards/auth.guard';
import { TermsNoticeController } from './terms-notice.controller';

/** Signs in whoever sends `x-user`, as the real guard does with a token. */
const signInByHeader: CanActivate = {
  canActivate(context: ExecutionContext) {
    const httpRequest = context.switchToHttp().getRequest();
    const id = httpRequest.headers['x-user'];
    if (!id) throw new UnauthorizedException();
    httpRequest.user = { id };
    return true;
  },
};

describe('the routes of the notice about new Terms', () => {
  const service = {
    pending: jest.fn(),
    markShown: jest.fn(),
    hide: jest.fn(),
    accept: jest.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TermsNoticeController],
      providers: [{ provide: TermsNoticeService, useValue: service }],
    })
      .overrideGuard(AuthGuard)
      .useValue(signInByHeader)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(() => app.close());

  it('answers an object when there is nothing to show', async () => {
    service.pending.mockResolvedValue(null);

    const response = await request(app.getHttpServer())
      .get('/terms/notice')
      .set('x-user', 'uid-1');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ notice: null });
    expect(service.pending).toHaveBeenCalledWith('uid-1');
  });

  it('refuses to answer without a session', async () => {
    const response = await request(app.getHttpServer()).get('/terms/notice');

    expect(response.status).toBe(401);
    expect(service.pending).not.toHaveBeenCalled();
  });

  it.each([
    ['shown', 'markShown', []],
    ['later', 'hide', []],
    ['accept', 'accept', [expect.objectContaining({ userAgent: 'a browser' })]],
  ] as const)(
    'acts for the signed-in person only on /%s',
    async (route, method, context) => {
      service[method].mockResolvedValue({});

      const response = await request(app.getHttpServer())
        .post(`/terms/notice/${route}`)
        .set('x-user', 'uid-1')
        .set('user-agent', 'a browser')
        .send({ version: '2.0.0', userId: 'uid-2' });

      expect(response.status).toBe(200);
      expect(service[method]).toHaveBeenCalledWith(
        'uid-1',
        '2.0.0',
        ...context,
      );
    },
  );

  it.each(['shown', 'later', 'accept'])(
    'refuses /%s without a session or a version',
    async (route) => {
      const path = `/terms/notice/${route}`;
      const signedOut = await request(app.getHttpServer())
        .post(path)
        .send({ version: '2.0.0' });
      const withoutVersion = await request(app.getHttpServer())
        .post(path)
        .set('x-user', 'uid-1')
        .send({});

      expect(signedOut.status).toBe(401);
      expect(withoutVersion.status).toBe(400);
      expect(service.markShown).not.toHaveBeenCalled();
      expect(service.hide).not.toHaveBeenCalled();
      expect(service.accept).not.toHaveBeenCalled();
    },
  );
});
