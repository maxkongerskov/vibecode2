import { memo, useState } from 'react'
import { Icon, IconButton } from '@modules/design-system'
import { diffStats, highlight, parseUnifiedDiff } from './highlight'

export interface CodeBlockProps {
  code: string
  lang?: string
  className?: string
  copyable?: boolean
}

/** Fenced code — authored syntax colours, mono face, quiet copy affordance. */
export const CodeBlock = memo(function CodeBlock({ code, lang, className, copyable = true }: CodeBlockProps) {
  const [copied, setCopied] = useState(false)
  const tokens = highlight(code, lang ?? '')
  const showBar = Boolean(lang) || copyable

  const copy = () => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    if (!clipboard) return
    void clipboard.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div className={`vc-code${className ? ` ${className}` : ''}`}>
      {showBar && (
        <div className="vc-code__bar">
          <span className="vc-code__lang">{lang || 'text'}</span>
          {copyable && (
            <IconButton
              icon={copied ? 'check' : 'copy'}
              label={copied ? 'Copied' : 'Copy code'}
              size="sm"
              variant="ghost"
              onClick={copy}
            />
          )}
        </div>
      )}
      <pre className="vc-code__pre" tabIndex={0}>
        <code>
          {tokens.map((token, index) =>
            token.kind === 'plain' ? (
              token.text
            ) : (
              <span key={index} className={`vc-syn vc-syn--${token.kind}`}>
                {token.text}
              </span>
            )
          )}
        </code>
      </pre>
    </div>
  )
})

export interface DiffBlockProps {
  path?: string
  /** Unified diff text. Empty renders the header only (a recorded hunk without its body yet). */
  text: string
}

const SIGN: Record<string, string> = { add: '+', del: '−', hunk: '', ctx: '', meta: '', file: '' }

/** Unified diff view: per-file header with +n −n, then signed lines. */
export function DiffBlock({ path, text }: DiffBlockProps) {
  const lines = parseUnifiedDiff(text)
  const stats = diffStats(text)
  const header = path ?? lines.find((line) => line.kind === 'file')?.text.replace(/^\+\+\+ (b\/)?/, '') ?? 'diff'
  return (
    <div className="vc-diff">
      <div className="vc-diff__head">
        <Icon name="file" size={14} />
        <span className="vc-diff__path">{header}</span>
        {stats.additions > 0 && <span className="vc-diff__stat vc-diff__stat--add">+{stats.additions}</span>}
        {stats.deletions > 0 && <span className="vc-diff__stat vc-diff__stat--del">−{stats.deletions}</span>}
      </div>
      {lines.length > 0 && (
        <div className="vc-diff__body" tabIndex={0}>
          {lines.map((line, index) => (
            <div key={index} className={`vc-diff__line vc-diff__line--${line.kind}`}>
              <span className="vc-diff__sign">{SIGN[line.kind]}</span>
              <span className="vc-diff__text">{line.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
