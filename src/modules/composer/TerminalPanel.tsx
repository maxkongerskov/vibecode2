// Lightweight terminal drawer for the chat's working directory. Main owns the shell
// process; this view streams output and sends lines through the workspace bridge.
import { useEffect, useRef, useState } from 'react'
import { Icon, IconButton } from '@modules/design-system'
import { windowWorkspace } from '@modules/session'

export interface TerminalPanelProps {
  cwd: string
  onClose?(): void
}

export function TerminalPanel({ cwd, onClose }: TerminalPanelProps) {
  const [id, setId] = useState<string | null>(null)
  const [output, setOutput] = useState('')
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const outputRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.terminalStart) return
    let live = true
    let terminalId: string | null = null
    const offData = workspace.onTerminalData?.((streamId, data) => {
      if (!live || (terminalId !== null && streamId !== terminalId)) return
      setOutput((current) => (current + data).slice(-64_000))
    })
    const offExit = workspace.onTerminalExit?.((streamId, code) => {
      if (!live || (terminalId !== null && streamId !== terminalId)) return
      setOutput((current) => `${current}\n[process exited${code === null ? '' : ` · ${code}`}]\n`)
      setId(null)
    })
    void workspace
      .terminalStart(cwd)
      .then((result) => {
        if (!live) {
          if (result.ok && result.id) void workspace.terminalStop?.(result.id)
          return
        }
        if (!result.ok || !result.id) {
          setError(result.error ?? 'Could not start a terminal.')
          return
        }
        terminalId = result.id
        setId(result.id)
      })
      .catch(() => setError('Could not start a terminal.'))
    return () => {
      live = false
      offData?.()
      offExit?.()
      if (terminalId) void windowWorkspace()?.terminalStop?.(terminalId)
    }
  }, [cwd])

  useEffect(() => {
    const node = outputRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [output])

  const send = (): void => {
    if (!id) return
    const line = input.endsWith('\n') ? input : `${input}\n`
    setOutput((current) => `${current}$ ${input}\n`)
    setInput('')
    void windowWorkspace()?.terminalInput?.(id, line)
  }

  return (
    <div className="vc-terminal" data-testid="terminal-panel">
      <div className="vc-terminal__head">
        <span className="vc-terminal__title">
          <Icon name="terminal" size={13} /> Terminal
        </span>
        <span className="vc-terminal__cwd" title={cwd}>{cwd}</span>
        {onClose ? <IconButton icon="close" label="Close terminal" size="sm" onClick={onClose} /> : null}
      </div>
      <pre className="vc-terminal__output" ref={outputRef} aria-live="polite">
        {error ?? output ?? ''}
      </pre>
      <form
        className="vc-terminal__form"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <span className="vc-terminal__prompt" aria-hidden="true">$</span>
        <input
          className="vc-terminal__input"
          data-testid="terminal-input"
          value={input}
          disabled={!id}
          spellCheck={false}
          autoComplete="off"
          aria-label="Terminal command"
          placeholder={id ? 'Run a command…' : 'Starting shell…'}
          onChange={(event) => setInput(event.target.value)}
        />
      </form>
    </div>
  )
}
