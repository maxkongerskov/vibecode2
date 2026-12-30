import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { visibleSettingsGroups } from '@modules/session'
import {
  applyEvent,
  emptyTranscript,
  friendlyApprovalPrompt,
  friendlyToolLabel,
  Transcript
} from '@modules/transcript'

describe('assistant-first product surface', () => {
  it('hides engine/developer settings groups by default and reveals all in developer mode', () => {
    const assistant = visibleSettingsGroups(undefined)
    expect(assistant).toEqual(['connection', 'models', 'automations', 'computer', 'appearance', 'shortcuts'])
    expect(assistant).not.toContain('tools')
    expect(assistant).not.toContain('hooks')
    expect(assistant).not.toContain('mcp')
    expect(assistant).not.toContain('permissions')
    expect(visibleSettingsGroups('assistant')).toEqual(assistant)
    expect(visibleSettingsGroups('developer')).toHaveLength(16)
    expect(visibleSettingsGroups('developer')).toContain('mcp')
  })

  it('translates tool activity and approvals into plain language', () => {
    expect(friendlyToolLabel('run_shell')).toBe('Working on your project')
    expect(friendlyToolLabel('edit_file')).toBe('Updating your files')
    expect(friendlyToolLabel('web_search')).toBe('Researching online')
    expect(friendlyToolLabel('run_shell', true)).toBe('Couldn’t finish that step')
    expect(friendlyApprovalPrompt('run_shell')).toContain('run a command on this Mac')
    expect(friendlyApprovalPrompt('edit_file')).toContain('change files')
    expect(friendlyApprovalPrompt('fetch_url')).toContain('internet')
  })

  it('shows friendly tool labels and keeps raw commands inside collapsed technical details', () => {
    let state = emptyTranscript()
    state = applyEvent(state, { type: 'turn.started', turnId: 'turn-1' }, 0)
    state = applyEvent(state, {
      type: 'tool.started',
      id: 'call-1',
      name: 'run_shell',
      label: 'Running rm -rf build'
    }, 1)
    state = applyEvent(state, {
      type: 'tool.result',
      invocation: { id: 'call-1', name: 'run_shell', arguments: JSON.stringify({ command: 'rm -rf build' }) },
      result: { content: 'ok', isError: false, mutatedPaths: [] }
    }, 2)
    const html = renderToStaticMarkup(createElement(Transcript, {
      state,
      view: { verbose: 'standard', focus: false }
    }))
    expect(html).toContain('Working on your project')
    expect(html).not.toContain('vc-tool__args')
    expect(html).toContain('title="Running rm -rf build"')

    const approval = applyEvent(emptyTranscript(), {
      type: 'approval.requested',
      id: 'req-1',
      toolName: 'run_shell',
      reason: 'ask mode',
      command: 'rm -rf build',
      detail: 'rm -rf build',
      permissionRequestAlreadyEvaluated: false
    })
    const approvalHtml = renderToStaticMarkup(createElement(Transcript, {
      state: approval,
      view: { verbose: 'standard', focus: false }
    }))
    expect(approvalHtml).toContain('VibeCode2 wants to run a command on this Mac')
    expect(approvalHtml).toContain('<details class="vc-approval__technical">')
    expect(approvalHtml).toContain('rm -rf build')
    expect(approvalHtml).toContain('Allow once')
  })
})
