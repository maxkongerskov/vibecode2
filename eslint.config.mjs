import js from '@eslint/js'
import tseslint from 'typescript-eslint'

// Module boundary rules (PLAN.md, "modular monolith"):
//  - a module is entered through its public index only: "@modules/<name>"
//  - renderer never imports main/preload internals; main/preload never import renderer
// Lint enforces this from day one, not convention.
const deepImport = {
  group: ['**/modules/*/*', '@modules/*/*'],
  message: 'Import a module through its public index only: "@modules/<name>".'
}
const rendererIntrusion = {
  group: ['**/main/**', '**/preload/**'],
  message: 'The renderer never imports main or preload internals; it talks to main over IPC.'
}
const mainIntrusion = {
  group: ['**/renderer/**'],
  message: 'Main and preload never import renderer code.'
}

export default tseslint.config(
  { ignores: ['out/**', 'node_modules/**', 'docs/**', 'build/**', 'dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [deepImport] }]
    }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [deepImport, rendererIntrusion] }]
    }
  },
  {
    files: ['src/main/**/*.{ts,tsx}', 'src/preload/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [deepImport, mainIntrusion] }]
    }
  }
)
