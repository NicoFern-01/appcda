// ESLint: analisis estatico (calidad ISO/IEC 5055 y desarrollo seguro ISO/IEC 27001 A.8.28).
// Solo lee el codigo: no cambia el comportamiento de la app. Politica: los errores reales
// (reglas "error") deben estar en cero; lo heredado queda como "warn" hasta resolverlo por etapas.
import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

const reglasComunes = {
  // Seguridad (CWE): las graves son error, las ruidosas (falsos positivos habituales) quedan en warn.
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-script-url': 'error',
  'security/detect-eval-with-expression': 'error',
  'security/detect-unsafe-regex': 'warn',
  'security/detect-buffer-noassert': 'error',
  'security/detect-new-buffer': 'error',
  'security/detect-pseudoRandomBytes': 'error',
  'security/detect-possible-timing-attacks': 'warn',
  'security/detect-non-literal-regexp': 'warn',
  'security/detect-object-injection': 'off', // falso positivo masivo en codigo con indices dinamicos
  // Confiabilidad y mantenibilidad
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
  'no-useless-assignment': 'warn',
  'preserve-caught-error': 'warn',
  'no-self-assign': 'warn',
  'no-control-regex': 'warn',
  'security/detect-non-literal-fs-filename': 'off', // la app corre en navegador (no hay fs); solo aplica a scripts de Node
  'no-empty': ['warn', { allowEmptyCatch: false }],
  'no-undef': 'error',
  'no-redeclare': 'warn',
  'no-prototype-builtins': 'warn',
  'no-useless-escape': 'warn',
  'no-case-declarations': 'warn',
  'no-inner-declarations': 'off',
  'eqeqeq': ['warn', 'smart'],
  'complexity': ['warn', { max: 60 }],
  'max-lines-per-function': ['warn', { max: 400, skipBlankLines: true, skipComments: true }]
};

export default [
  { ignores: ['dist/**', 'node_modules/**', 'test-results/**', 'playwright-report/**', '.claude/**', 'public/**', 'rules-test/**'] },
  js.configs.recommended,
  security.configs.recommended,
  {
    // app.js es un script clasico con funciones globales usadas desde onclick="".
    files: ['app.js', 'db.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, firebase: 'readonly', Chart: 'readonly', XLSX: 'readonly' } },
    rules: { ...reglasComunes, 'no-unused-vars': 'off', 'no-undef': 'warn' }
  },
  {
    files: ['src/**/*.js', 'vite.config.js', 'eslint.config.js', 'tools/**/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    rules: reglasComunes
  },
  {
    files: ['tests/**/*.js', 'playwright.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
    rules: { ...reglasComunes, 'max-lines-per-function': 'off', complexity: 'off', 'no-empty': 'off', 'security/detect-non-literal-regexp': 'off',
    // El codigo dentro de page.evaluate() corre en el navegador y usa funciones globales de la app.
    'no-undef': 'off',
    // Las pruebas XSS usan a proposito cargas maliciosas (javascript:, eval) para verificar que la app las bloquea.
    'no-eval': 'off', 'no-new-func': 'off', 'no-script-url': 'off', 'no-async-promise-executor': 'off', 'security/detect-eval-with-expression': 'off' }
  }
];
