import { readTermsNoticeSettings } from './terms-notice.config';

const valid = {
  TERMS_UPDATE_NOTICE_VERSION: '2.0.0',
  TERMS_UPDATE_NOTICE_DATE: '2030-01-31',
  TERMS_UPDATE_NOTICE_URL: 'https://example.com/terms',
};

describe('the settings of the notice about new Terms', () => {
  it('is off, without a complaint, when nothing is set', () => {
    expect(readTermsNoticeSettings({})).toEqual({ config: null, invalid: [] });
  });

  it('is on with a version, a day and an address', () => {
    expect(readTermsNoticeSettings(valid)).toEqual({
      config: {
        version: '2.0.0',
        publishedAt: new Date('2030-01-31T00:00:00.000Z'),
        url: 'https://example.com/terms',
      },
      invalid: [],
    });
  });

  it('takes the exact moment of the publication', () => {
    const { config } = readTermsNoticeSettings({
      ...valid,
      TERMS_UPDATE_NOTICE_DATE: '2030-01-31T22:30:00+01:00',
    });

    expect(config?.publishedAt.toISOString()).toBe('2030-01-31T21:30:00.000Z');
  });

  it.each(Object.keys(valid))(
    'stays off and names %s when it is missing',
    (name) => {
      expect(readTermsNoticeSettings({ ...valid, [name]: '' })).toEqual({
        config: null,
        invalid: [name],
      });
    },
  );

  it.each([
    ['TERMS_UPDATE_NOTICE_VERSION', 'latest'],
    ['TERMS_UPDATE_NOTICE_VERSION', 'v2.0.0'],
    ['TERMS_UPDATE_NOTICE_VERSION', '2.0'],
    ['TERMS_UPDATE_NOTICE_VERSION', '02.0.0'],
    ['TERMS_UPDATE_NOTICE_VERSION', `2.0.${'1'.repeat(61)}`],
    ['TERMS_UPDATE_NOTICE_DATE', '31.01.2030'],
    ['TERMS_UPDATE_NOTICE_DATE', '2030-02-31'],
    ['TERMS_UPDATE_NOTICE_DATE', '2030-02-31T22:30:00Z'],
    ['TERMS_UPDATE_NOTICE_DATE', '2030-01-31T25:00:00Z'],
    ['TERMS_UPDATE_NOTICE_DATE', '2030-01-31T22:30:00'],
    ['TERMS_UPDATE_NOTICE_URL', '/terms'],
    ['TERMS_UPDATE_NOTICE_URL', 'javascript:alert(1)'],
    ['TERMS_UPDATE_NOTICE_URL', 'https:example.com/terms'],
    ['TERMS_UPDATE_NOTICE_URL', 'https://'],
  ])('stays off when %s is %s', (name, value) => {
    expect(readTermsNoticeSettings({ ...valid, [name]: value })).toEqual({
      config: null,
      invalid: [name],
    });
  });
});
