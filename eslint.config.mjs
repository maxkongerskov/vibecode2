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
// Explicit module sides (src/modules/README.md): an import may only point at a module on
// the caller's side, or at a shared module.
const MAIN_ONLY = ['projects', 'engine-bridge']
const RENDERER_ONLY = ['session', 'transcript', 'instrument', 'composer', 'modes', 'permissions']
const sidePatterns = (names) =>
  names.flatMap((name) => [
    `@modules/${name}`,
    `@modules/${name}/*`,
    `**/modules/${name}`,
    `**/modules/${name}/*`,
    `../${name}`,
    `../${name}/*`,
    `../../${name}`,
    `../../${name}/*`,
    `../../../modules/${name}`,
    `../../../modules/${name}/*`
  ])
const rendererImportingMain = {
  group: sidePatterns(MAIN_ONLY),
  message: 'These modules are main-only; the renderer reaches them over IPC only.'
}
const mainImportingRenderer = {
  group: sidePatterns(RENDERER_ONLY),
  message: 'These modules are renderer-only; main and preload never import them.'
}
const unknownModule = {
  group: ['@modules/*'],
  message: 'Only modules listed in src/modules/README.md may be imported.'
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
      'no-restricted-imports': ['error', { patterns: [deepImport, rendererIntrusion, rendererImportingMain] }]
    }
  },
  {
    files: ['src/main/**/*.{ts,tsx}', 'src/preload/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [deepImport, mainIntrusion, mainImportingRenderer] }]
    }
  }
)
