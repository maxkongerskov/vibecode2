// Terminal drawer backed by a real persistent PTY in main and xterm.js in the renderer.
// The PTY and its ring buffer survive closing the drawer; raw keys, ANSI, alternate-screen
// apps, Ctrl-C and resize all pass through. Closing the panel only hides it.
import { useEffect, useRef, useState } from 'react'
import '@xterm/xterm/css/xterm.css'
import type { Terminal as XTerm } from '@xterm/xterm'
import type { FitAddon as XFitAddon } from '@xterm/addon-fit'
import { Icon, IconButton } from '@modules/design-system'
import { windowWorkspace } from '@modules/session'

export interface TerminalPanelProps {
  cwd: string
  onClose?(): void
}

function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

export function TerminalPanel({ cwd, onClose }: TerminalPanelProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const idRef = useRef<string | null>(null)
  const [status, setStatus] = useState('Starting shell…')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const workspace = windowWorkspace()
    if (!workspace?.terminalStart) {
      setError('Terminal is only available in the desktop app.')
      setStatus('')
      return
    }
    const startTerminal = workspace.terminalStart.bind(workspace)
    let live = true
    let terminal: XTerm | null = null
    let fit: XFitAddon | null = null
    let observer: ResizeObserver | null = null
    let offData: (() => void) | undefined
    let offExit: (() => void) | undefined
    let dataId: string | null = null

    const boot = async (): Promise<void> => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
      if (!live || !hostRef.current) return
      terminal = new Terminal({
        cursorBlink: true,
        fontFamily: cssVar('--vc-font-mono', 'monospace'),
        fontSize: 12,
        lineHeight: 1.25,
        scrollback: 5000,
        theme: {
          background: cssVar('--vc-code-bg', cssVar('--vc-canvas', '')),
          foreground: cssVar('--vc-ink', ''),
          cursor: cssVar('--vc-accent', ''),
          selectionBackground: cssVar('--vc-selection', '')
        }
      })
      fit = new FitAddon()
      terminal.loadAddon(fit)
      terminal.open(hostRef.current)
      termRef.current = terminal
      try {
        fit.fit()
      } catch {
        // host may not be laid out yet; ResizeObserver fits shortly
      }

      offData = workspace.onTerminalData?.((streamId, data) => {
        if (streamId === dataId || (dataId === null && streamId !== '')) terminal?.write(data)
      })
      offExit = workspace.onTerminalExit?.((streamId, code) => {
        if (streamId !== dataId) return
        terminal?.write(`\r\n\x1b[2m[process exited${code === null ? '' : ` · ${code}`}]\x1b[0m\r\n`)
        setStatus('Terminal ended.')
      })

      try {
        const started = await startTerminal(cwd)
        if (!live) return
        if (!started.ok || !started.id) {
          setError(started.error ?? 'Could not start a terminal.')
          setStatus('')
          return
        }
        dataId = started.id
        idRef.current = started.id
        if (started.history) terminal.write(started.history)
        setStatus('')
        terminal.onData((data) => {
          if (dataId) void workspace.terminalInput?.(dataId, data)
        })
        const resize = (): void => {
          if (!live || !terminal || !fit || !dataId) return
          try {
            fit.fit()
            void workspace.terminalResize?.(dataId, terminal.cols, terminal.rows)
          } catch {
            // ignore transient layout measurements
          }
        }
        observer = new ResizeObserver(resize)
        observer.observe(hostRef.current)
        requestAnimationFrame(resize)
        terminal.focus()
      } catch {
        if (live) {
          setError('Could not start a terminal.')
          setStatus('')
        }
      }
    }
    void boot()
    return () => {
      live = false
      observer?.disconnect()
      offData?.()
      offExit?.()
      terminal?.dispose()
      termRef.current = null
      idRef.current = dataId
    }
  }, [cwd])

  const endTerminal = (): void => {
    const id = idRef.current
    if (!id) return
    void windowWorkspace()?.terminalStop?.(id)
    idRef.current = null
    setStatus('Terminal ended.')
  }

  return (
    <div className="vc-terminal" data-testid="terminal-panel">
      <div className="vc-terminal__head">
        <span className="vc-terminal__title">
          <Icon name="terminal" size={13} /> Terminal
        </span>
        <span className="vc-terminal__cwd" title={cwd}>{cwd}</span>
        <IconButton icon="trash" label="End terminal" size="sm" onClick={endTerminal} />
        {onClose ? <IconButton icon="close" label="Hide terminal" size="sm" onClick={onClose} /> : null}
      </div>
      <div className="vc-terminal__host" data-testid="terminal-input" ref={hostRef} />
      {status || error ? (
        <div className="vc-terminal__status" role={error ? 'alert' : 'status'}>
          {error ?? status}
        </div>
      ) : null}
    </div>
  )
}
