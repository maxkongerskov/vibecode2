// Split a `git diff` into per-file chunks so the review sheet can render one DiffBlock
// per file (each with its own +/− header). Pure and DOM-free so tests can import it.

export interface ReviewDiffChunk {
  path: string
  text: string
}

function pathFromChunk(chunk: string): string {
  const plus = chunk.match(/^\+\+\+ (?:b\/)?(.+)$/m)
  if (plus && plus[1] && plus[1] !== '/dev/null') return plus[1].trim()
  const minus = chunk.match(/^--- (?:a\/)?(.+)$/m)
  if (minus && minus[1] && minus[1] !== '/dev/null') return minus[1].trim()
  const header = chunk.match(/^diff --git a\/(.+?) b\/.+$/m)
  return header?.[1] ?? 'diff'
}

/** "diff --git a/x b/x\n…" → [{path: "x", text: "diff --git …"}]. */
export function splitDiffByFile(diff: string): ReviewDiffChunk[] {
  const text = diff.replace(/\r\n/g, '\n')
  if (text.trim() === '') return []
  const starts: number[] = []
  const pattern = /^diff --git /gm
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) starts.push(match.index)
  if (starts.length === 0) return [{ path: pathFromChunk(text), text }]
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? text.length
    const chunk = text.slice(start, end).replace(/\n+$/, '\n')
    return { path: pathFromChunk(chunk), text: chunk }
  })
}
