import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'apps/site/next-env.d.ts', 'contracts/**', 'fixtures/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  {
    files: ['apps/glasses/src/**', 'apps/miniapp/src/**'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
