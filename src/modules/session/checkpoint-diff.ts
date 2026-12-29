// Small line-diff builder for checkpoint previews. Bounded line counts keep the LCS
// table cheap; oversized files fall back to whole-file remove/add hunks.
export interface DiffLine {
  kind: ' ' | '-' | '+'
  text: string
}

const MAX_LCS_LINES = 350

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)
  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    return [
      ...a.map((text) => ({ kind: '-' as const, text })),
      ...b.map((text) => ({ kind: '+' as const, text }))
    ]
  }
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: ' ', text: a[i] })
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      out.push({ kind: '-', text: a[i] })
      i += 1
    } else {
      out.push({ kind: '+', text: b[j] })
      j += 1
    }
  }
  while (i < a.length) {
    out.push({ kind: '-', text: a[i] })
    i += 1
  }
  while (j < b.length) {
    out.push({ kind: '+', text: b[j] })
    j += 1
  }
  return out
}

export function buildCheckpointDiff(path: string, before: string, after: string): string {
  const lines = diffLines(before, after)
  const oldCount = lines.filter((line) => line.kind !== '+').length
  const newCount = lines.filter((line) => line.kind !== '-').length
  const head = [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldCount} +1,${newCount} @@`
  ]
  const body = lines.map((line) => `${line.kind}${line.text}`)
  return [...head, ...body].join('\n')
}
