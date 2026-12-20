/**
 * Deleting an account finds its Ever ID links by the account they name, in the real database: with
 * the index of `database.rules.json`, and also in a database that does not have those rules yet,
 * where a query made with `get` is refused and no account deletion would finish.
 */
import type * as admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { httpRequest } from '../../../../test/support/http';
import {
  clearEmulators,
  EMULATOR_PROJECT,
  emulatorApp,
} from '../../../../test/setup-emulators';
import { EverIdLinkService } from './ever-id-link.service';

const RULES = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', '..', 'database.rules.json'),
  'utf8',
);

const loadRules = async (rules: string) => {
  const answer = await httpRequest(
    'PUT',
    `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}/.settings/rules.json?ns=${EMULATOR_PROJECT}`,
    { headers: { Authorization: 'Bearer owner' }, body: rules },
  );
  expect(answer.status).toBe(200);
};

const withoutIndex = () => {
  const rules = JSON.parse(RULES);
  delete rules.rules.ever_identities['.indexOn'];
  return JSON.stringify(rules);
};

describe('the Ever ID links of a deleted account', () => {
  let app: admin.app.App;
  let links: EverIdLinkService;

  beforeEach(async () => {
    app = emulatorApp();
    await clearEmulators(app);
    links = new EverIdLinkService({
      getDatabaseRef: (path: string) => app.database().ref(path),
    } as any);
  });

  afterEach(async () => {
    await loadRules(RULES);
    await app.delete();
  });

  const query = () =>
    app.database().ref('ever_identities').orderByChild('uid').equalTo('gone');

  it.each([
    ['with the index of the rules', () => RULES, true],
    ['without it', withoutIndex, false],
  ])('%s, all are removed', async (_name, rules, indexed) => {
    await loadRules(rules());
    const base = {
      issuer: 'i',
      emailAtLink: 'a@example.test',
      linkMethod: 'explicit' as const,
    };
    await links.link({ ...base, subject: 'listed', uid: 'gone' });
    await links.link({ ...base, subject: 'left', uid: 'gone' });
    await links.link({ ...base, subject: 'other', uid: 'kept' });
    await app
      .database()
      .ref(`ever_identities_by_uid/gone/${links.key('i', 'left')}`)
      .remove();
    // `get` tells whether the database has the index: it is refused without one.
    await expect(
      query()
        .get()
        .then(() => true)
        .catch(() => false),
    ).resolves.toBe(indexed);

    await expect(links.forgetAllForUser('gone')).resolves.toBe(2);

    const left = (await app.database().ref().get()).val();
    expect(Object.keys(left.ever_identities)).toEqual([
      links.key('i', 'other'),
    ]);
    expect(Object.keys(left.ever_identities_by_uid)).toEqual(['kept']);
  });
});
