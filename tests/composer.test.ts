// Phase 5: the Composer surface rendered without a browser — mode chips in their real
// states (Think hidden for unknown models), model menu capability summaries, the
// connection test readout, the queue bar, and busy → Stop.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  Composer,
  PermissionMenu,
  PermissionsMenu,
  basicGroupState,
  contextLabel,
  modelDescription,
  setBasicGroup,
  type ComposerModel,
  type ComposerProps
} from '@modules/composer'
import { DEFAULT_MODES, detectThinking, type ModesState } from '@modules/modes'

const html = (props: Partial<ComposerProps> = {}): string =>
  renderToStaticMarkup(
    createElement(Composer, {
      value: '',
      onChange: () => undefined,
      onSubmit: () => undefined,
      busy: false,
      modes: DEFAULT_MODES,
      onModesChange: () => undefined,
      capability: detectThinking('qwen3-8b'),
      models: [],
      activeModelId: null,
      ...props
    })
  )

describe('contextLabel / modelDescription', () => {
  it('never invents a window', () => {
    expect(contextLabel(8192)).toBe('8K context')
    expect(contextLabel(131_072)).toBe('128K context')
    expect(contextLabel(1_048_576)).toBe('1M context')
    expect(contextLabel(3000)).toBe('3000 context')
    expect(contextLabel(undefined)).toBe('Context unknown')
    expect(contextLabel(0)).toBe('Context unknown')
  })

  it('summarises context + thinking for the model menu', () => {
    const qwen: ComposerModel = { id: 'qwen3-8b', contextLength: 32_768, thinking: detectThinking('qwen3-8b') }
    expect(modelDescription(qwen)).toBe('32K context · Thinking')
    expect(modelDescription({ id: 'mock-model', thinking: null })).toBe('Context unknown · No thinking')
  })
})

describe('Composer chips', () => {
  it('renders Think only for recognised thinking models, with the chip short value', () => {
    const thinking = html()
    expect(thinking).toContain('aria-label="Think"')
    expect(thinking).toContain('>Med<')

    const plain = html({ capability: null })
    expect(plain).not.toContain('aria-label="Think"')
  })

  it('shows the chip values for the current modes', () => {
    const modes: ModesState = { think: 'high', verbose: 'quiet', focus: true, permission: 'plan' }
    const markup = html({ modes })
    expect(markup).toContain('aria-label="Verbose"')
    expect(markup).toContain('>Quiet<')
    expect(markup).toContain('>Plan only<')
    expect(markup).toContain('aria-pressed="true"') // Focus chip is on
    expect(markup).toContain('>High<')
  })

  it('labels the safety control and flags Full access', () => {
    const marked = html({ modes: { ...DEFAULT_MODES, permission: 'full' } })
    expect(marked).toContain('>Full access<')
    expect(marked).toContain('vc-chip--warn')
  })

  it('does not render the Model chip when the stage hides it', () => {
    expect(html()).toContain('aria-label="Model"')
    expect(html({ showModel: false })).not.toContain('aria-label="Model"')
  })
})

describe('basic permissions popover', () => {
  const shell = { id: 'shell', label: 'Run shell', tools: ['run_shell'] }

  it('sets and reads whole-tool permission groups while preserving custom rules', () => {
    const custom = { kind: 'allow' as const, tool: 'run_shell', ruleContent: 'git status' }
    const allowed = setBasicGroup([custom], shell, 'allow')
    expect(allowed).toEqual([custom, { kind: 'allow', tool: 'run_shell' }])
    expect(basicGroupState(allowed, shell)).toBe('allow')

    const denied = setBasicGroup(allowed, shell, 'deny')
    expect(denied).toEqual([custom, { kind: 'deny', tool: 'run_shell' }])
    expect(basicGroupState(denied, shell)).toBe('deny')

    const asked = setBasicGroup(denied, shell, 'ask')
    expect(asked).toEqual([custom, { kind: 'ask', tool: 'run_shell' }])
    expect(basicGroupState(asked, shell)).toBe('ask')
  })

  it('renders a Rules chip that opens a small popover instead of the full sheet', () => {
    const markup = renderToStaticMarkup(
      createElement(PermissionsMenu, {
        rules: [],
        onChange: () => undefined,
        onOpenPermissions: () => undefined
      })
    )
    expect(markup).toContain('aria-label="Rules"')
    expect(markup).toContain('aria-haspopup="dialog"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).not.toContain('permissions-sheet')
  })
})


describe('Unsloth-style permission menu', () => {
  it('renders the Permissions header, sandbox state toggle and all mode rows', () => {
    const markup = renderToStaticMarkup(
      createElement(PermissionMenu, {
        modes: { ...DEFAULT_MODES, permission: 'ask' },
        onModesChange: () => undefined,
        sandbox: true,
        onSandboxChange: () => undefined,
        defaultOpen: true
      })
    )
    expect(markup).toContain('data-testid="permission-menu"')
    expect(markup).toContain('Permissions')
    expect(markup).toContain('data-testid="permission-sandbox"')
    expect(markup).toContain('Enabled')
    expect(markup).toContain('Ask for approval')
    expect(markup).toContain('Ask before using tools or the internet')
    expect(markup).toContain('Approve for me')
    expect(markup).toContain('Only ask for actions that look risky')
    expect(markup).toContain('Run automatically')
    expect(markup).toContain('Never ask. MCP runs outside the sandbox')
    expect(markup).toContain('Full access')
    expect(markup).toContain('Full access to your computer')
    expect(markup).toContain('Plan only')
    expect(markup).toContain('vc-permission-row--full')
  })

  it('shows Sandbox Disabled under Full access even when the stored sandbox prop is true', () => {
    const markup = renderToStaticMarkup(
      createElement(PermissionMenu, {
        modes: { ...DEFAULT_MODES, permission: 'full' },
        onModesChange: () => undefined,
        sandbox: true,
        onSandboxChange: () => undefined,
        defaultOpen: true
      })
    )
    expect(markup).toContain('data-enabled="false"')
    expect(markup).toContain('Disabled')
    expect(markup).toContain('Full access is on')
    // Sandbox toggle is disabled only when the shell did not supply a handler.
    const noHandler = renderToStaticMarkup(
      createElement(PermissionMenu, {
        modes: { ...DEFAULT_MODES, permission: 'ask' },
        onModesChange: () => undefined,
        sandbox: true,
        defaultOpen: true
      })
    )
    expect(noHandler).toContain('disabled')
  })
})

describe('Composer actions and readouts', () => {
  it('swaps Send for Stop while busy and shows the queue bar', () => {
    const idle = html({ value: 'hello', queued: null })
    expect(idle).toContain('data-testid="composer-send"')
    expect(idle).toContain('data-busy="false"')
    expect(idle).not.toContain('data-testid="composer-stop"')
    expect(idle).not.toContain('data-testid="queue-bar"')

    const busy = html({ busy: true, onStop: () => undefined, queued: 'follow up' })
    expect(busy).toContain('data-testid="composer-stop"')
    expect(busy).toContain('data-busy="true"')
    expect(busy).toContain('data-testid="queue-bar"')
    expect(busy).toContain('follow up')
  })

  it('shows a Steer action while busy when steering is enabled', () => {
    const markup = html({ busy: true, value: 'change course', onSteer: () => undefined, onStop: () => undefined })
    expect(markup).toContain('data-testid="composer-steer"')
    expect(markup).toContain('Steer')
    expect(markup).toContain('next safe checkpoint')
    expect(markup).toContain('data-testid="composer-stop"')
    expect(markup).not.toContain('Interrupt and steer')
    const empty = html({ busy: true, value: '   ', onSteer: () => undefined, onStop: () => undefined })
    expect(empty).toContain('data-testid="composer-steer"')
    expect(empty).toContain('disabled=""')
  })

  it('shows calm pending steer feedback distinct from the queue bar and hides it at rest', () => {
    const idle = html({ pendingSteer: 'focus on tests' })
    expect(idle).not.toContain('data-testid="steer-bar"')
    const pending = html({ busy: true, pendingSteer: 'focus on tests', onSteer: () => undefined, onStop: () => undefined })
    expect(pending).toContain('data-testid="steer-bar"')
    expect(pending).toContain('>Steered<')
    expect(pending).toContain('focus on tests')
    expect(pending).toContain('role="status"')
    expect(pending).not.toContain('data-testid="queue-bar"')
    // Queued wording stays on the queue bar only.
    const both = html({
      busy: true,
      queued: 'after this turn',
      pendingSteer: 'focus on tests',
      onSteer: () => undefined,
      onStop: () => undefined
    })
    expect(both).toContain('data-testid="steer-bar"')
    expect(both).toContain('data-testid="queue-bar"')
    expect(both).toContain('>Queued<')
    expect(both).toContain('>Steered<')
  })

  it('shows the connection readout in each state with a test button', () => {
    const probing = html({ connection: { state: 'probing' }, onTestConnection: () => undefined })
    expect(probing).toContain('data-testid="connection-status"')
    expect(probing).toContain('data-state="probing"')
    expect(probing).toContain('Connecting…')
    expect(probing).toContain('data-testid="connection-test"')
    expect(probing).toContain('disabled=""') // cannot test while probing

    const models: ComposerModel[] = [
      { id: 'qwen3-8b', contextLength: 32_768, thinking: detectThinking('qwen3-8b') },
      { id: 'mock-model', thinking: null }
    ]
    const ok = html({
      connection: { state: 'ok', latencyMs: 14 },
      onTestConnection: () => undefined,
      models,
      activeModelId: 'qwen3-8b'
    })
    expect(ok).toContain('data-state="ok"')
    expect(ok).toContain('Connected · 2 models · 14 ms')
    expect(ok).toContain('qwen3-8b')

    const error = html({ connection: { state: 'error', error: 'ECONNREFUSED' } })
    expect(error).toContain('data-state="error"')
    expect(error).toContain('Unreachable · ECONNREFUSED')
  })

  it('hides the connection readout when the model chip is hidden', () => {
    expect(html({ showModel: false, connection: { state: 'ok' } })).not.toContain('data-testid="connection-status"')
  })
})
