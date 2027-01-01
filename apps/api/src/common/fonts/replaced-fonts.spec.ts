import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { serveReplacedFonts } from './replaced-fonts';

const PUBLIC_PATH = join(__dirname, '..', '..', '..', 'public');
const FONTS_PATH = join(PUBLIC_PATH, 'fonts');
const LICENCE_FILE = /^(OFL|LICENSE)\.txt$/;
const RELEASED_ADDRESSES = [
  ['/fonts/Avenir/Avenir.otf', 'Nunito_Sans/NunitoSans-Regular.ttf'],
  ['/fonts/Marker_Felt/Marker%20Felt.ttf', 'Boogaloo/Boogaloo-Regular.ttf'],
  ['/fonts/Octavia/Octavia.otf', 'Rouge_Script/RougeScript-Regular.ttf'],
];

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

  it.each(RELEASED_ADDRESSES)(
    'answers the old address %s with %s',
    async (oldAddress, newFile) => {
      const response = await request(app.getHttpServer())
        .get(oldAddress)
        .responseType('blob')
        .expect(200);

      const newFont = readFileSync(join(FONTS_PATH, newFile));
      expect(newFont.equals(response.body)).toBe(true);
    },
  );

  it('leaves the address of every other font alone', async () => {
    const address = '/fonts/Lobster/Lobster-Regular.ttf';

    const response = await request(app.getHttpServer())
      .get(address)
      .responseType('blob')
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
