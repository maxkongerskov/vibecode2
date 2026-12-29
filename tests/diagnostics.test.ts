import { describe, expect, it } from 'vitest'
import { parseTscOutput } from '@modules/projects'

describe('project diagnostics', () => {
  it('parses tsc output into relative structured problems and dedupes', () => {
    const out = `src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.\n\nsrc/util.ts(3,1): warning TS6133: 'x' is declared but its value is never read.\n`
    expect(parseTscOutput(out, '/tmp/project')).toEqual([
      { file: 'src/app.ts', line: 12, column: 5, severity: 'error', message: "Type 'string' is not assignable to type 'number'.", source: 'TS2322' },
      { file: 'src/util.ts', line: 3, column: 1, severity: 'warning', message: "'x' is declared but its value is never read.", source: 'TS6133' }
    ])
    expect(parseTscOutput(out + out, '/tmp/project')).toHaveLength(2)
  })
})
