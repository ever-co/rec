// Flat ESLint config. Next 16 removed the `next lint` command, and `eslint-config-next@16` ships
// flat configs and needs ESLint 9, so `lint` now runs the ESLint CLI (see package.json scripts).
// The rule set is the one the old .eslintrc.json had, in the same extend order:
//   next, next/typescript, next/core-web-vitals, eslint:recommended,
//   plugin:@typescript-eslint/recommended, prettier        (+ the overrides below)
// The only old entry not carried over is `@next/next/no-script-in-document`: that rule no longer
// exists in @next/eslint-plugin-next 16. The rules that the new plugin lines ADD on top of the old
// sets are downgraded to warnings, not removed - see the comments in the rules block.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import next from 'eslint-config-next';
import nextTypescript from 'eslint-config-next/typescript';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

export default [
  ...next,
  ...nextCoreWebVitals,
  js.configs.recommended,
  // typescript-eslint's recommended set comes last of the extended sets, exactly like in the old
  // .eslintrc.json: its `eslint-recommended` overrides switch the core rules it cannot judge
  // (`no-undef`, `no-redeclare`, ...) off for the files it parses.
  ...nextTypescript,
  prettier,
  {
    // The old config's "env": { jest: true, node, browser, commonjs, amd }. eslint-config-next
    // already provides the browser and node globals; the Jest ones are added here.
    languageOptions: {
      globals: {
        jest: 'readonly',
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
      },
    },
    rules: {
      // ---- the overrides the old .eslintrc.json had, unchanged ----
      '@next/next/no-html-link-for-pages': ['error', 'pages'],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'react-hooks/exhaustive-deps': 'warn',
      'react/no-unescaped-entities': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',

      // ---- eslint-plugin-react-hooks 7 (via eslint-config-next@16) adds these to its recommended
      // set; the preset of the previous line only had rules-of-hooks and exhaustive-deps. They are
      // React Compiler rules and this portal is not written for the compiler yet, so they are
      // reported as warnings (visible, not enforced) - the same choice
      // apps/extensions/eslint.config.mjs documents for the extension. ----
      'react-hooks/static-components': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/globals': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/error-boundaries': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/set-state-in-render': 'warn',
      'react-hooks/config': 'warn',
      'react-hooks/gating': 'warn',

      // ---- typescript-eslint 8 (via eslint-config-next@16): `no-require-imports` replaced
      // `no-var-requires` and `ban-types` was split into three rules. The old config allowed
      // require() in the JS config files and jest helpers, and allowed `Object`/`{}` as type
      // names, so these four follow apps/extensions/eslint.config.mjs. ----
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-wrapper-object-types': 'off',

      // ---- new in eslint:recommended with ESLint 9 (not in the ESLint 8 set the old config used)
      // and it fires on a test that passes a constant to the code under test on purpose. ----
      'no-constant-binary-expression': 'warn',
    },
  },
];
