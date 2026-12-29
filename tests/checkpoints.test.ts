import { describe, expect, it } from 'vitest'
import { buildCheckpointDiff, diffLines } from '@modules/session'

describe('checkpoint diff previews', () => {
  it('builds a unified diff for modified files', () => {
    const diff = buildCheckpointDiff('src/app.ts', 'const a = 1\nconst b = 2\n', 'const a = 1\nconst b = 3\nconst c = 4\n')
    expect(diff.split('\n')).toEqual([
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,3 @@',
      ' const a = 1',
      '-const b = 2',
      '+const b = 3',
      '+const c = 4'
    ])
  })

  it('marks created and deleted files as full additions/removals', () => {
    expect(diffLines('', 'new\nline\n')).toEqual([
      { kind: '+', text: 'new' },
      { kind: '+', text: 'line' }
    ])
    expect(diffLines('old\n', '')).toEqual([{ kind: '-', text: 'old' }])
  })
})
