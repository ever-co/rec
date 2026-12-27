import type { ComponentType, ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import type { AppProps } from 'next/app';
import en from '../i18n/locales/en.json';
import es from '../i18n/locales/es.json';
import ar from '../i18n/locales/ar.json';

// The server has no reader's language and renders English. The browser has to start there as well,
// or React drops the server's HTML, and only then show the reader's language.

jest.mock('pages/_index', () => () => null);
jest.mock('components/shared/TermsGate', () => () => null);
jest.mock('components/shell/ShellContext', () => ({
  ShellProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const html = document.documentElement;
const text = () => document.querySelector('[data-testid="text"]')?.textContent;

/** The app as one page load sees it: its own copy of React, i18next and the portal's setup. */
const load = () => {
  jest.resetModules();
  const React = require('react');
  const { useTranslation } = require('react-i18next');
  const App: ComponentType<any> = require('pages/_app').default;
  const firstT: { current?: (key: string) => string } = {};
  // Memoised, so only its own subscription to i18next can re-render it.
  const Page = React.memo(function Page() {
    const { t } = useTranslation();
    firstT.current ??= t;
    return <p data-testid="text">{t('common.language')}</p>;
  });
  const props = { Component: Page, pageProps: {} } as unknown as AppProps;
  return {
    act: React.act as (callback: () => Promise<void>) => Promise<void>,
    i18n: require('i18n/config').default,
    firstT,
    tree: <App {...props} />,
  };
};

const reader = (navigatorLanguage: string, stored?: string) => {
  window.localStorage.clear();
  if (stored) window.localStorage.setItem('i18nextLng', stored);
  Object.defineProperty(window.navigator, 'languages', {
    value: [navigatorLanguage],
    configurable: true,
  });
};

describe('the first render in the browser', () => {
  let container: HTMLDivElement;
  let root: Root | undefined;
  let app: ReturnType<typeof load>;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia ??= (() => ({
      matches: false,
      addListener: () => undefined,
      removeListener: () => undefined,
    })) as any;
    // In jsdom the server render warns about every layout effect.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    reader('en-US');
    const server = load();
    container = document.createElement('div');
    container.innerHTML = require('react-dom/server').renderToString(
      server.tree,
    );
    document.body.appendChild(container);
  });

  afterEach(async () => {
    await app.act(async () => root?.unmount());
    container.remove();
    jest.restoreAllMocks();
  });

  const hydrate = async () => {
    const serverNode = document.querySelector('[data-testid="text"]');
    expect(text()).toBe(en.common.language);
    app = load();
    const errors: string[] = [];
    await app.act(async () => {
      root = require('react-dom/client').hydrateRoot(container, app.tree, {
        onRecoverableError: (error: Error) => errors.push(error.message),
      });
    });
    expect(errors).toEqual([]);
    expect(document.querySelector('[data-testid="text"]')).toBe(serverNode);
  };

  it.each([
    ['the saved language', 'en-US', 'es', es, 'es ltr'],
    ['the language of the browser', 'es-ES', undefined, es, 'es ltr'],
    ['a right-to-left language', 'ar-EG', undefined, ar, 'ar rtl'],
    ['English', 'en-US', undefined, en, 'en ltr'],
    ['English for a language not shipped', 'ja-JP', undefined, en, 'en ltr'],
  ])(
    'keeps the server HTML, then shows %s',
    async (_, navigatorLanguage, stored, strings, page) => {
      reader(navigatorLanguage, stored);
      await hydrate();

      expect(text()).toBe(strings.common.language);
      expect(`${html.lang} ${html.dir}`).toBe(page);
      expect(window.localStorage.getItem('i18nextLng')).toBe(
        stored ?? navigatorLanguage,
      );
      // A callback that kept the first render's `t` speaks the reader's language too.
      expect(app.firstT.current?.('common.language')).toBe(
        strings.common.language,
      );
    },
  );

  it('still saves a language picked later', async () => {
    reader('es-ES');
    await hydrate();
    await app.act(async () => {
      await app.i18n.changeLanguage('ar');
    });
    expect(text()).toBe(ar.common.language);
    expect(window.localStorage.getItem('i18nextLng')).toBe('ar');
  });
});
