// Phase 5: the Composer surface rendered without a browser — mode chips in their real
// states (Think hidden for unknown models), model menu capability summaries, the
// connection test readout, the queue bar, and busy → Stop.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  Composer,
  composerModelDescription,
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
    expect(
      composerModelDescription({
        ...qwen,
        provider: { kind: 'lmStudio', label: 'LM Studio', baseURL: 'http://127.0.0.1:1234/v1' },
        loaded: true
      })
    ).toBe('LM Studio · Loaded · 32K context · Thinking')
  })

  it('shows a folder attachment tile with its name, parent location and own kind', () => {
    const markup = html({
      attachments: [{ path: '/Users/me/Desktop/Notes', name: 'Notes', kind: 'folder' }],
      onRemoveAttachment: () => undefined
    })
    expect(markup).toContain('data-kind="folder"')
    expect(markup).toContain('vc-attachment--folder')
    expect(markup).toContain('Notes')
    expect(markup).toContain('vc-attachment__location')
    expect(markup).toContain('>Desktop<')
    expect(markup).toContain('aria-label="Remove Notes"')
  })
})

describe('Composer chips', () => {
  it('offers a labeled Behavior control grouped into Response and Guardrails', () => {
    const markup = html({ onRulesChange: () => undefined, rules: [], ruleCount: 0 })
    expect(markup).toContain('data-testid="composer-behavior"')
    expect(markup).toContain('aria-label="Agent behavior"')
    expect(markup).toContain('>Behavior<')
    expect(markup).toContain('>Response<')
    expect(markup).toContain('>Guardrails<')
    expect(markup).not.toContain('data-testid="composer-more"')
  })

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

  it('labels the safety control and flags Bypass permissions', () => {
    const marked = html({ modes: { ...DEFAULT_MODES, permission: 'full' } })
    expect(marked).toContain('>Bypass permissions<')
    expect(marked).toContain('vc-chip--warn')
  })

  it('shows only the current permission state and chevron on the chip', () => {
    const markup = renderToStaticMarkup(
      createElement(PermissionMenu, {
        modes: DEFAULT_MODES,
        onModesChange: () => undefined,
        sandbox: true,
        onSandboxChange: () => undefined
      })
    )
    expect(markup).toContain('Approve for me')
    expect(markup).toContain('vc-chip__chevron')
    expect(markup).not.toContain('vc-chip__label')
    expect(markup).not.toContain('>Permission<')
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
    expect(markup).toContain('Bypass permissions')
    expect(markup).toContain('Skip approvals and turn the sandbox off')
    expect(markup).toContain('Plan only')
    expect(markup).toContain('vc-permission-row--full')
  })

  it('shows Sandbox Disabled under Bypass permissions even when the stored sandbox prop is true', () => {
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
    expect(markup).toContain('Bypass permissions is on')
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
  it('turns the send button into a stop square while busy', () => {
    const idle = html({ value: 'hello' })
    expect(idle).toContain('data-testid="composer-send"')
    expect(idle).toContain('data-busy="false"')
    expect(idle).not.toContain('data-testid="composer-stop"')

    const busy = html({ busy: true, value: 'follow up', onStop: () => undefined })
    expect(busy).not.toContain('data-testid="composer-send"')
    expect(busy).toContain('data-testid="composer-stop"')
    expect(busy).toContain('aria-label="Stop"')
    expect(busy).toContain('vc-composer__send--stop')
    expect(busy).toContain('data-busy="true"')
  })

  it('keeps Steer actions out of the input card', () => {
    const markup = html({ busy: true, value: 'change course', onStop: () => undefined })
    expect(markup).not.toContain('data-testid="composer-steer"')
    expect(markup).not.toContain('data-testid="steer-bar"')
    expect(markup).not.toContain('data-testid="queue-bar"')
    const empty = html({ busy: true, value: '   ', onStop: () => undefined })
    expect(empty).not.toContain('data-testid="composer-send"')
    expect(empty).toContain('data-testid="composer-stop"')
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
