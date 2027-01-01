import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { REPLACED_FONTS, serveReplacedFonts } from './replaced-fonts';

const PUBLIC_PATH = join(__dirname, '..', '..', '..', 'public');
const FONTS_PATH = join(PUBLIC_PATH, 'fonts');
const LICENCE_FILE = /^(OFL|LICENSE)\.txt$/;

describe('the fonts the API serves', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({}).compile();
    app = testingModule.createNestApplication<NestExpressApplication>();
    app.use(serveReplacedFonts);
    app.useStaticAssets(PUBLIC_PATH);
    await app.init();
  });

  afterAll(() => app.close());

  it.each(Object.entries(REPLACED_FONTS))(
    'answers the old address %s with the font that took its place',
    async (oldAddress, newAddress) => {
      const response = await request(app.getHttpServer())
        .get(oldAddress)
        .buffer()
        .expect(200);

      const newFont = readFileSync(join(PUBLIC_PATH, newAddress));
      expect(newFont.equals(response.body)).toBe(true);
    },
  );

  it('leaves the address of every other font alone', async () => {
    const address = '/fonts/Lobster/Lobster-Regular.ttf';

    const response = await request(app.getHttpServer())
      .get(address)
      .buffer()
      .expect(200);

    const font = readFileSync(join(PUBLIC_PATH, address));
    expect(font.equals(response.body)).toBe(true);
  });

  it.each(readdirSync(FONTS_PATH))(
    'keeps the licence text beside %s',
    (family) => {
      const files = readdirSync(join(FONTS_PATH, family));

      expect(files.some((file) => LICENCE_FILE.test(file))).toBe(true);
    },
  );
});
