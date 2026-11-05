import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

const useT = 'use t(key) from src/i18n.';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'src-tauri/target', 'src-tauri/gen'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  // No literal strings in JSX: all UI text must come from src/i18n/en.json via t().
  {
    files: ['src/**/*.tsx'],
    ignores: ['**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXText[value=/[A-Za-z0-9]/]',
          message: `Literal JSX text is not allowed: ${useT}`,
        },
        {
          selector: 'JSXExpressionContainer > Literal[value=/[A-Za-z0-9]/]',
          message: `Literal JSX string is not allowed: ${useT}`,
        },
        {
          selector: 'JSXAttribute[name.name=/^(title|alt|placeholder|aria-label)$/] > Literal',
          message: `Literal UI attribute string is not allowed: ${useT}`,
        },
      ],
    },
  },
  { files: ['*.js', '*.ts', 'scripts/*.mjs'], languageOptions: { globals: globals.node } },
);
