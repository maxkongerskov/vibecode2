// The Phase-2 gate surface: every primitive and its states on one screen, in both
// themes. Route: #/kitchen. Reviewed against DIRECTION §4 (motion + type) before
// primitives are used by the transcript, composer and sheets.
import { useEffect, useState } from 'react'
import {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  IconButton,
  Input,
  Sheet,
  Switch,
  ToastProvider,
  useToast,
  type BadgeTone
} from './primitives'
import { Icon, type IconName } from './icons'

type Theme = 'light' | 'dark'

function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}

const ICON_SAMPLE: IconName[] = [
  'chat',
  'folder',
  'folder-open',
  'git-branch',
  'cpu',
  'terminal',
  'file',
  'shield',
  'search',
  'settings',
  'focus',
  'bolt',
  'clock',
  'question',
  'command',
  'sidebar'
]

const BADGES: [BadgeTone, string][] = [
  ['neutral', 'Plan only'],
  ['ok', 'Done'],
  ['warn', 'Waiting for you'],
  ['err', 'Error'],
  ['think', 'Thinking'],
  ['accent', 'Link']
]

function ToastDemo() {
  const toast = useToast()
  return (
    <div className="vc-row">
      <Button onClick={() => toast.push('Session saved')}>Neutral toast</Button>
      <Button onClick={() => toast.push('Connected to Unsloth Studio', 'ok')}>
        OK toast
      </Button>
      <Button
        onClick={() =>
          toast.push('Approval needed before running the command', 'warn')
        }
      >
        Warn toast
      </Button>
      <Button onClick={() => toast.push('Backend unreachable', 'err')}>
        Error toast
      </Button>
    </div>
  )
}

export function KitchenSink() {
  const [theme, setThemeState] = useState<Theme>(() =>
    typeof document !== 'undefined' &&
    document.documentElement.dataset.theme === 'light'
      ? 'light'
      : 'dark'
  )
  const [sheetOpen, setSheetOpen] = useState(false)
  const [chipValue, setChipValue] = useState('High')
  const [focus, setFocus] = useState(false)
  const [name, setName] = useState('')
  const [memoryOn, setMemoryOn] = useState(false)
  const [hooksOn, setHooksOn] = useState(true)

  useEffect(() => {
    setTheme(theme)
  }, [theme])

  const toggleTheme = () =>
    setThemeState((t) => (t === 'dark' ? 'light' : 'dark'))

  return (
    <ToastProvider>
      <div className="vc-kitchen" data-testid="kitchen-sink">
        <header className="vc-kitchen__head">
          <div>
            <div className="vc-kitchen__eyebrow">VibeCode2 · design system</div>
            <h1 className="vc-kitchen__title">Primitives</h1>
          </div>
          <div className="vc-row">
            <Button
              icon={theme === 'dark' ? 'eye' : 'eye-off'}
              onClick={toggleTheme}
            >
              {theme === 'dark' ? 'Dark' : 'Light'} theme
            </Button>
          </div>
        </header>

        <section className="vc-kitchen__section">
          <h2>Button</h2>
          <div className="vc-row">
            <Button variant="primary" icon="arrow-up">
              Primary
            </Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="quiet">Quiet</Button>
            <Button variant="danger" icon="trash">
              Danger
            </Button>
            <Button variant="primary" disabled>
              Disabled
            </Button>
          </div>
          <div className="vc-row">
            <Button size="sm" variant="primary">
              Small primary
            </Button>
            <Button size="sm">Small ghost</Button>
            <Button size="sm" disabled>
              Small disabled
            </Button>
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>IconButton</h2>
          <div className="vc-row">
            <IconButton icon="plus" label="New chat" />
            <IconButton icon="settings" label="Settings" variant="outlined" />
            <IconButton icon="arrow-up" label="Send" variant="solid" />
            <IconButton icon="trash" label="Delete" variant="danger" />
            <IconButton icon="close" label="Disabled" disabled />
            <IconButton
              icon="more"
              label="Small"
              size="sm"
              variant="outlined"
            />
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>Chip</h2>
          <div className="vc-row">
            <Chip
              icon="bolt"
              label="Think"
              value={chipValue}
              items={['Off', 'Low', 'Medium', 'High', 'Max'].map((v) => ({
                id: v,
                label: v,
                selected: chipValue === v,
                description:
                  v === 'Max' ? 'Slowest, most deliberate' : undefined,
                onSelect: () => setChipValue(v)
              }))}
            />
            <Chip
              label="Permission"
              value={focus ? 'Auto-edit' : 'Ask first'}
              tone="warn"
              items={[
                {
                  id: 'plan',
                  label: 'Plan only',
                  description: 'Read-only at dispatch',
                  onSelect: () => setFocus(true)
                },
                {
                  id: 'build',
                  label: 'Ask first',
                  selected: !focus,
                  onSelect: () => setFocus(false)
                }
              ]}
            />
            <Chip
              icon="focus"
              label="Focus"
              active={focus}
              onClick={() => setFocus((v) => !v)}
            />
            <Chip label="Disabled" disabled />
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>Input</h2>
          <div className="vc-grid-2">
            <Input
              label="Endpoint"
              placeholder="http://127.0.0.1:8888/v1"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              label="Hint"
              hint="Local OpenAI-compatible base URL"
              defaultValue="http://127.0.0.1:11434/v1"
            />
            <Input
              label="Error"
              error="No model server answers on this port"
              defaultValue="http://127.0.0.1:9/v1"
            />
            <Input label="Disabled" disabled defaultValue="locked" />
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>Switch</h2>
          <div className="vc-kitchen__stack">
            <Switch
              label="Project memory"
              hint="Inject the project brief at the start of every turn."
              checked={memoryOn}
              onChange={setMemoryOn}
            />
            <Switch
              label="Hooks"
              hint="Run the hooks this desk wrote, and only those."
              checked={hooksOn}
              onChange={setHooksOn}
            />
            <Switch
              label="Computer use"
              checked={false}
              onChange={() => {}}
              disabled
              locked="Owned by the browser agent (Phase 9)."
            />
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>Divider · Badge · Card</h2>
          <div className="vc-row">
            {BADGES.map(([tone, label]) => (
              <Badge key={label} tone={tone}>
                {label}
              </Badge>
            ))}
          </div>
          <Divider label="Compaction boundary" />
          <div className="vc-grid-2">
            <Card
              title="Card"
              actions={<IconButton icon="more" label="Card actions" size="sm" />}
            >
              One flat fill and one hairline — never two strokes.
            </Card>
            <Card title="Inset card" inset flat>
              Flat, inset, no border.
            </Card>
          </div>
        </section>

        <section className="vc-kitchen__section">
          <h2>Sheet</h2>
          <div className="vc-row">
            <Button variant="primary" onClick={() => setSheetOpen(true)}>
              Open sheet
            </Button>
          </div>
          <Sheet
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            title="Run command?"
            subtitle="The agent wants to run a shell command in this project."
            footer={
              <>
                <Button onClick={() => setSheetOpen(false)}>Deny</Button>
                <Button variant="primary" onClick={() => setSheetOpen(false)}>
                  Allow once
                </Button>
              </>
            }
          >
            <p className="vc-kitchen__prose">
              Sheets slide from the right at t-panel (320 ms).
            </p>
            <pre className="vc-kitchen__code">npm run check</pre>
          </Sheet>
        </section>

        <section className="vc-kitchen__section">
          <h2>Toast</h2>
          <ToastDemo />
        </section>

        <section className="vc-kitchen__section">
          <h2>Icons — 18 px grid, 1.5 px stroke</h2>
          <div className="vc-kitchen__icons">
            {ICON_SAMPLE.map((name) => (
              <div key={name} className="vc-kitchen__icon">
                <Icon name={name} size={18} />
                <span>{name}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </ToastProvider>
  )
}
