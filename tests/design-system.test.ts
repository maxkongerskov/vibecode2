import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..')
const srcDir = join(root, 'src')
const tokensPath = join(srcDir, 'modules/design-system/tokens.css')
const tokens = readFileSync(tokensPath, 'utf8')

// The values written in DIRECTION.md §4 — the design authority. If the token file and
// the document disagree, one of them is wrong.
const palettePairs: [string, string, string][] = [
  ['--vc-canvas', '#FAFAFA', '#171717'],
  ['--vc-surface', '#FFFFFF', '#1F1F1F'],
  ['--vc-ink', '#18181B', '#ECECEC'],
  ['--vc-muted', '#71717A', '#9A9A9A'],
  ['--vc-hairline', '#E4E4E7', '#2C2C2C'],
  ['--vc-accent', '#3556F0', '#8A9BFF'],
  ['--vc-accent-ink', '#FFFFFF', '#0F1020']
]

const semanticColors: [string, string][] = [
  ['--vc-ok', '#2F8F5B'],
  ['--vc-warn', '#B9761A'],
  ['--vc-err', '#C03A2C'],
  ['--vc-think', '#7C6BD9'],
  ['--vc-tool', '#52525B']
]

const scaleTokens = [
  '--vc-font-prose',
  '--vc-font-ui',
  '--vc-font-mono',
  '--vc-text-prose',
  '--vc-leading-prose',
  '--vc-text-ui',
  '--vc-leading-ui',
  '--vc-text-mono',
  '--vc-leading-mono',
  '--vc-measure',
  '--vc-space-1',
  '--vc-space-2',
  '--vc-space-3',
  '--vc-space-4',
  '--vc-space-6',
  '--vc-space-8',
  '--vc-radius-control',
  '--vc-radius-card',
  '--vc-radius-composer',
  '--vc-radius-sheet',
  '--vc-sidebar-width',
  '--vc-titlebar-height',
  '--vc-t-fast',
  '--vc-t-base',
  '--vc-t-slow',
  '--vc-t-panel',
  '--vc-ease',
  '--vc-spring-send-stiff',
  '--vc-spring-send-damping'
]

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

describe('design tokens', () => {
  it('defines every palette colour as the light/dark pair DIRECTION §4 names', () => {
    for (const [name, light, dark] of palettePairs) {
      const pattern = new RegExp(`${name}:\\s*light-dark\\(\\s*${light},\\s*${dark}\\s*\\)`, 'i')
      expect(tokens, name).toMatch(pattern)
    }
  })

  it('defines every semantic colour DIRECTION §4 names', () => {
    for (const [name, value] of semanticColors) {
      expect(tokens, name).toMatch(new RegExp(`${name}:\\s*${value}`, 'i'))
    }
  })

  it('defines the type, space, shape, layout and motion scales', () => {
    for (const name of scaleTokens) {
      expect(tokens, name).toContain(`${name}:`)
    }
  })

  it('is the only source file that carries a raw colour', () => {
    const offenders = walk(srcDir)
      .filter((file) => /\.(ts|tsx|css|html)$/.test(file))
      .filter((file) => file !== tokensPath)
      .flatMap((file) => {
        const hits = readFileSync(file, 'utf8').match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
        return hits.map((hit) => `${relative(root, file)}: ${hit}`)
      })
    expect(offenders).toEqual([])
  })
})
