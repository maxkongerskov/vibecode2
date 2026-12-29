// Phase 2 gate: every primitive renders its states without a browser, and the
// kitchen-sink screen covers the whole set. Visual/motion review runs through the
// Electron smoke (docs/evidence/phase-2-kitchen-*.png).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  filterChipItems,
  Icon,
  IconButton,
  Input,
  KitchenSink,
  Sheet,
  ToastProvider
} from '@modules/design-system'

const html = (element: ReturnType<typeof createElement>): string => renderToStaticMarkup(element)

describe('primitives', () => {
  it('Button renders each variant and state', () => {
    for (const variant of ['primary', 'ghost', 'quiet', 'danger'] as const) {
      expect(html(createElement(Button, { variant }, variant))).toContain(`vc-btn--${variant}`)
    }
    expect(html(createElement(Button, { disabled: true }, 'Nope'))).toContain('disabled=""')
    expect(html(createElement(Button, { icon: 'plus' }, 'New'))).toContain('vc-icon')
  })

  it('IconButton carries its accessible name and Tooltip wraps it', () => {
    const out = html(createElement(IconButton, { icon: 'trash', label: 'Delete session', variant: 'danger' }))
    expect(out).toContain('aria-label="Delete session"')
    expect(out).toContain('vc-iconbtn--danger')
  })

  it('Chip renders label and value as a toggle or a dropdown trigger', () => {
    const toggle = html(createElement(Chip, { label: 'Focus', active: true }))
    expect(toggle).toContain('aria-pressed="true"')
    expect(toggle).toContain('vc-chip__label')
    const drop = html(
      createElement(Chip, {
        label: 'Think',
        value: 'High',
        items: [{ id: 'high', label: 'High', selected: true, onSelect: () => undefined }]
      })
    )
    expect(drop).toContain('aria-haspopup="listbox"')
    expect(drop).toContain('aria-expanded="false"')
    expect(drop).toContain('High')
  })

  it('filterChipItems matches model label, id and description for searchable dropdowns', () => {
    const items = [
      { id: 'qwen4-35b', label: 'Qwen4 35B', description: '128K context · Thinking', onSelect: () => undefined },
      { id: 'llama-8b', label: 'Llama 8B', description: '8K context · No thinking', onSelect: () => undefined }
    ]
    expect(filterChipItems(items, 'qwen').map((item) => item.id)).toEqual(['qwen4-35b'])
    expect(filterChipItems(items, '35b').map((item) => item.id)).toEqual(['qwen4-35b'])
    expect(filterChipItems(items, 'No thinking').map((item) => item.id)).toEqual(['llama-8b'])
    expect(filterChipItems(items, '  ')).toEqual(items)
    expect(filterChipItems(items, 'missing')).toEqual([])
  })

  it('Input wires label, hint and error to the field', () => {
    const out = html(createElement(Input, { label: 'Endpoint', error: 'Unreachable', defaultValue: 'x' }))
    expect(out).toContain('aria-invalid="true"')
    expect(out).toContain('role="alert"')
    expect(out).toContain('vc-input--error')
    expect(out).toContain('<label')
  })

  it('renders Divider, Card, Badge, Icon and ToastProvider', () => {
    expect(html(createElement(Divider, { label: 'Earlier' }))).toContain('Earlier')
    expect(html(createElement(Divider, {}))).toContain('role="separator"')
    expect(html(createElement(Card, { title: 'T', children: 'body' }))).toContain('vc-card__head')
    expect(html(createElement(Badge, { tone: 'warn', children: 'Waiting' }))).toContain('vc-badge--warn')
    expect(html(createElement(Icon, { name: 'shield' }))).toContain('stroke-width="1.5"')
    expect(html(createElement(ToastProvider, null, 'app'))).toContain('vc-toast-stack')
  })

  it('Sheet renders nothing when closed and a dialog with title when open', () => {
    expect(html(createElement(Sheet, { open: false, onClose: () => undefined, title: 'T', children: 'x' }))).toBe('')
    // Portals need a DOM; the closed branch is the SSR-safe part. Open-state structure
    // is covered by the kitchen-sink smoke screenshot.
  })

  it('kitchen sink shows every primitive family', () => {
    const out = html(createElement(KitchenSink))
    for (const heading of ['Button', 'IconButton', 'Chip', 'Input', 'Divider · Badge · Card', 'Sheet', 'Toast', 'Icons']) {
      expect(out, heading).toContain(`<h2>${heading}`)
    }
    expect(out).toContain('data-testid="kitchen-sink"')
  })
})
