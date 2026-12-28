// Assistant prose markdown — a deliberately small, dependency-free parser tuned for
// model output in a code desk: paragraphs, headings, lists, quotes, tables, rules, fenced
// code, and inline code / bold / italic / strike / links. Unclosed fences stay code
// blocks while the model is still streaming.
import { memo, useMemo, type MouseEvent, type ReactNode } from 'react'
import { CodeBlock } from './CodeBlock'

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'del'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }

export type MdBlock =
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'heading'; level: number; inlines: Inline[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: MdBlock[][] }
  | { type: 'blockquote'; blocks: MdBlock[] }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'hr' }

/* ── Inline ─────────────────────────────────────────────────────────────────── */

function findEmphasisClose(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '*' && text[i + 1] !== '*' && text[i - 1] !== '*' && text[i - 1] !== ' ') return i
  }
  return -1
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let buffer = ''
  const flush = () => {
    if (buffer) {
      out.push({ type: 'text', text: buffer })
      buffer = ''
    }
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i] ?? ''
    if (ch === '`') {
      const end = text.indexOf('`', i + 1)
      if (end !== -1) {
        flush()
        out.push({ type: 'code', text: text.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const marker = text.slice(i, i + 2)
      const end = text.indexOf(marker, i + 2)
      if (end !== -1 && end > i + 2) {
        flush()
        out.push({ type: 'strong', children: parseInline(text.slice(i + 2, end)) })
        i = end + 2
        continue
      }
    }
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2)
      if (end !== -1 && end > i + 2) {
        flush()
        out.push({ type: 'del', children: parseInline(text.slice(i + 2, end)) })
        i = end + 2
        continue
      }
    }
    if (ch === '*' && text[i + 1] !== ' ' && text[i + 1] !== '*' && text[i - 1] !== '*') {
      const end = findEmphasisClose(text, i + 1)
      if (end !== -1) {
        flush()
        out.push({ type: 'em', children: parseInline(text.slice(i + 1, end)) })
        i = end + 1
        continue
      }
    }
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1)
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2)
        if (closeParen !== -1) {
          flush()
          out.push({
            type: 'link',
            href: text.slice(closeBracket + 2, closeParen),
            children: parseInline(text.slice(i + 1, closeBracket))
          })
          i = closeParen + 1
          continue
        }
      }
    }
    if (ch === '\\' && i + 1 < text.length) {
      buffer += text[i + 1]
      i += 2
      continue
    }
    buffer += ch
    i += 1
  }
  flush()
  return out
}

/* ── Blocks ─────────────────────────────────────────────────────────────────── */

const FENCE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/
const HEADING = /^(#{1,6})\s+(.*)$/
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^\s{0,3}>/
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/

function isBlockStart(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line)
}

function isTableDelimiter(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function indentOf(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0
}

export function parseMarkdown(source: string): MdBlock[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'))
}

function parseBlocks(lines: string[]): MdBlock[] {
  const blocks: MdBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (line.trim() === '') {
      i += 1
      continue
    }

    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[2] ?? '```'
      const close = new RegExp(`^\\s{0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`)
      const lang = (fence[3] ?? '').trim().split(/\s+/)[0] ?? ''
      const body: string[] = []
      i += 1
      while (i < lines.length && !close.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '')
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ type: 'code', lang, text: body.join('\n') })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: (heading[1] ?? '#').length, inlines: parseInline((heading[2] ?? '').trim()) })
      i += 1
      continue
    }

    if (RULE.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    if (QUOTE.test(line)) {
      const inner: string[] = []
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        inner.push((lines[i] ?? '').replace(/^\s{0,3}>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'blockquote', blocks: parseBlocks(inner) })
      continue
    }

    const listStart = LIST_ITEM.exec(line)
    if (listStart) {
      const ordered = /\d/.test(listStart[2] ?? '')
      const baseIndent = indentOf(line)
      const start = ordered ? parseInt(listStart[2] ?? '1', 10) || 1 : 1
      const items: MdBlock[][] = []
      while (i < lines.length) {
        const current = lines[i] ?? ''
        const match = LIST_ITEM.exec(current)
        if (!match) break
        if (indentOf(current) !== baseIndent) break
        if (/\d/.test(match[2] ?? '') !== ordered) break
        const itemLines: string[] = [match[3] ?? '']
        i += 1
        while (i < lines.length) {
          const next = lines[i] ?? ''
          if (next.trim() === '') {
            const after = lines[i + 1] ?? ''
            if (after.trim() !== '' && indentOf(after) > baseIndent) {
              itemLines.push('')
              i += 1
              continue
            }
            break
          }
          if (indentOf(next) > baseIndent) {
            itemLines.push(next.slice(baseIndent + 2))
            i += 1
            continue
          }
          const nextItem = LIST_ITEM.exec(next)
          if (nextItem && indentOf(next) === baseIndent) break
          if (!nextItem && !isBlockStart(next)) {
            itemLines.push(next.trim())
            i += 1
            continue
          }
          break
        }
        items.push(parseBlocks(itemLines))
      }
      blocks.push({ type: 'list', ordered, start, items })
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && isTableDelimiter(lines[i + 1] ?? '')) {
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && (lines[i] ?? '').trim() !== '' && (lines[i] ?? '').includes('|')) {
        rows.push(splitRow(lines[i] ?? ''))
        i += 1
      }
      blocks.push({ type: 'table', head, rows })
      continue
    }

    const paragraph: string[] = [line.trim()]
    i += 1
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !isBlockStart(lines[i] ?? '')) {
      paragraph.push((lines[i] ?? '').trim())
      i += 1
    }
    blocks.push({ type: 'paragraph', inlines: parseInline(paragraph.join('\n')) })
  }
  return blocks
}

/* ── Render ─────────────────────────────────────────────────────────────────── */

const SAFE_LINK = /^(https?:|mailto:)/i

function openExternal(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  event.preventDefault()
  if (SAFE_LINK.test(href)) window.open(href, '_blank', 'noopener,noreferrer')
}

function renderInline(inlines: Inline[], keyPrefix: string): ReactNode[] {
  return inlines.map((inline, index) => {
    const key = `${keyPrefix}-${index}`
    switch (inline.type) {
      case 'text':
        return <TextWithBreaks key={key} text={inline.text} />
      case 'code':
        return (
          <code key={key} className="vc-md__code">
            {inline.text}
          </code>
        )
      case 'strong':
        return <strong key={key}>{renderInline(inline.children, key)}</strong>
      case 'em':
        return <em key={key}>{renderInline(inline.children, key)}</em>
      case 'del':
        return <del key={key}>{renderInline(inline.children, key)}</del>
      case 'link':
        return (
          <a key={key} className="vc-md__link" href={inline.href} onClick={(event) => openExternal(event, inline.href)}>
            {renderInline(inline.children, key)}
          </a>
        )
    }
  })
}

function TextWithBreaks({ text }: { text: string }) {
  const parts = text.split('\n')
  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {part}
          {index < parts.length - 1 ? <br /> : null}
        </span>
      ))}
    </>
  )
}

function renderBlocks(blocks: MdBlock[], prefix: string): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${prefix}-${index}`
    switch (block.type) {
      case 'paragraph':
        return <p key={key}>{renderInline(block.inlines, key)}</p>
      case 'heading': {
        const level = Math.min(Math.max(block.level, 1), 6)
        const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
        return <Tag key={key}>{renderInline(block.inlines, key)}</Tag>
      }
      case 'code':
        return <CodeBlock key={key} code={block.text} lang={block.lang || undefined} />
      case 'list': {
        const items = block.items.map((item, itemIndex) => (
          <li key={`${key}-${itemIndex}`}>
            {item.length === 1 && item[0]?.type === 'paragraph' ? (
              renderInline(item[0].inlines, `${key}-${itemIndex}`)
            ) : (
              renderBlocks(item, `${key}-${itemIndex}`)
            )}
          </li>
        ))
        return block.ordered ? (
          <ol key={key} start={block.start !== 1 ? block.start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        )
      }
      case 'blockquote':
        return <blockquote key={key}>{renderBlocks(block.blocks, key)}</blockquote>
      case 'table':
        return (
          <div key={key} className="vc-md__table-wrap">
            <table className="vc-md__table">
              <thead>
                <tr>
                  {block.head.map((cell, cellIndex) => (
                    <th key={cellIndex}>{renderInline(parseInline(cell), `${key}-h-${cellIndex}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex}>{renderInline(parseInline(cell), `${key}-${rowIndex}-${cellIndex}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      case 'hr':
        return <hr key={key} />
    }
  })
}

export interface MarkdownProps {
  text: string
  className?: string
}

/** Prose renderer. Memoised: an unchanged block's text skips the whole parse. */
export const Markdown = memo(function Markdown({ text, className }: MarkdownProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return <div className={`vc-md${className ? ` ${className}` : ''}`}>{renderBlocks(blocks, 'b')}</div>
})
