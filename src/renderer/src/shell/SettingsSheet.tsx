// Settings (Phase 6 slice): appearance + the default local backend + where the store
// lives. Phase 8 widens this into Connection / Models / Permissions / Hooks / Skills /
// MCP / Memory / Appearance / Shortcuts.
import { Button, Sheet } from '@modules/design-system'
import type { BackendKind } from '@modules/protocol'
import {
  BACKEND_CHOICES,
  CUSTOM_BASE_URL_DEFAULT,
  type ThemeChoice,
  type WorkspaceState
} from '@modules/session'

export interface SettingsSheetProps {
  open: boolean
  onClose(): void
  state: WorkspaceState
  onDefaultBackend(kind: BackendKind): void
  onTheme(theme: ThemeChoice): void
}

const THEMES: { id: ThemeChoice; label: string; hint: string }[] = [
  { id: 'system', label: 'System', hint: 'Follow macOS' },
  { id: 'light', label: 'Light', hint: 'Paper' },
  { id: 'dark', label: 'Dark', hint: 'Lamplight' }
]

export function SettingsSheet({ open, onClose, state, onDefaultBackend, onTheme }: SettingsSheetProps) {
  const settings = state.settings
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Settings"
      subtitle="Appearance and connection — everything stays on this Mac"
      width={460}
      footer={
        <Button variant="primary" onClick={onClose} data-testid="settings-done">
          Done
        </Button>
      }
    >
      <section className="vc-settings__group" data-testid="settings-sheet">
        <h3 className="vc-settings__heading">Appearance</h3>
        <div className="vc-settings__themes" role="group" aria-label="Theme">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={`vc-settings__theme${settings.theme === theme.id ? ' is-active' : ''}`}
              aria-pressed={settings.theme === theme.id}
              data-testid={`theme-${theme.id}`}
              onClick={() => onTheme(theme.id)}
            >
              <span className="vc-settings__theme-label">{theme.label}</span>
              <span className="vc-settings__theme-hint">{theme.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="vc-settings__group">
        <h3 className="vc-settings__heading">Default backend for new chats</h3>
        <ul className="vc-settings__backends" role="group" aria-label="Default backend">
          {BACKEND_CHOICES.map((choice) => {
            const active = settings.backend.kind === choice.kind
            const url =
              choice.baseURL ??
              (choice.kind === 'custom'
                ? (settings.backend.kind === 'custom' ? settings.backend.baseURL : undefined) ?? CUSTOM_BASE_URL_DEFAULT
                : '')
            return (
              <li key={choice.kind}>
                <button
                  type="button"
                  className={`vc-settings__backend${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  data-testid="settings-backend"
                  data-backend={choice.kind}
                  onClick={() => onDefaultBackend(choice.kind)}
                >
                  <span className="vc-settings__backend-label">{choice.label}</span>
                  <span className="vc-settings__backend-url">{url}</span>
                </button>
              </li>
            )
          })}
        </ul>
        <p className="vc-settings__note">Existing chats keep the backend they were started on.</p>
      </section>

      <section className="vc-settings__group">
        <h3 className="vc-settings__heading">Store</h3>
        <code className="vc-settings__path" data-testid="settings-store-path">
          {state.storePath || 'Unavailable'}
        </code>
        <p className="vc-settings__note">
          Conversations, settings and per-project mode memory live here. No cloud sync, no telemetry.
        </p>
      </section>
    </Sheet>
  )
}
