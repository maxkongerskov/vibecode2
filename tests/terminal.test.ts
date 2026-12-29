import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TerminalPanel } from '@modules/composer'

describe('terminal panel', () => {
  it('renders a shell prompt and command input', () => {
    const markup = renderToStaticMarkup(createElement(TerminalPanel, { cwd: '/tmp/project' }))
    expect(markup).toContain('data-testid="terminal-panel"')
    expect(markup).toContain('data-testid="terminal-input"')
    expect(markup).toContain('/tmp/project')
    expect(markup).toContain('Starting shell…')
  })
})
