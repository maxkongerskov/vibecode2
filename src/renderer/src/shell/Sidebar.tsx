// Sidebar (DIRECTION §7): calm Claude Desktop-style rail — New chat, search, vertical
// sections (Chats · Projects · Models), recents, and one account/settings row at the foot.
// Chats are the recents list; Projects bind folders and own the isolate-in-worktree default;
// Models picks the default local backend for new chats.
import { useEffect, useRef, useState } from 'react'
import { Button, Icon, IconButton } from '@modules/design-system'
import { isCloudBackendKind, type BackendKind } from '@modules/protocol'
import {
  BACKEND_CHOICES,
  CUSTOM_BASE_URL_DEFAULT,
  filterProjects,
  filterSessions,
  relativeTimeLabel,
  sortSessions,
  scheduleLabel,
  type Automation,
  type WorkspaceProject,
  type WorkspaceSearchResult,
  type WorkspaceSession,
  type WorkspaceState
} from '@modules/session'

export type SidebarSection = 'chats' | 'projects' | 'schedule' | 'models'

export interface SidebarProps {
  state: WorkspaceState
  now: number
  section: SidebarSection
  onSection(section: SidebarSection): void
  query: string
  onQuery(query: string): void
  binding: boolean
  onNewChat(): void
  onSelectSession(id: string, turnId?: string): void
  onBindProject(): void
  onRemoveProject(id: string): void
  onSetActiveProject(id: string): void
  onSetIsolation(id: string, isolate: boolean): void
  onDefaultBackend(kind: BackendKind): void
  onOpenSettings(): void
  onForkSession(id: string): void
  onTogglePin(id: string): void
  onSetSessionsPinned(ids: string[], pinned: boolean): void
  onRenameSession(id: string, title: string): void
  onMoveSession?(id: string, projectId: string): void
  onDuplicateSession(id: string): void
  onExportSession(id: string): void
  onCopySession(id: string): void
  onDeleteSession(id: string): void
  onDeleteSessions(ids: string[]): void
  searchResults?: WorkspaceSearchResult[]
  automations?: Automation[]
  onToggleAutomation?(id: string, enabled: boolean): void
  onRunAutomation?(task: Automation): void
  onOpenScheduleSettings?(): void
  folded?: boolean
  onToggleFold?(): void
}

const TABS: { id: SidebarSection; label: string; icon: 'chat' | 'folder' | 'clock' | 'cpu' }[] = [
  { id: 'chats', label: 'Chats', icon: 'chat' },
  { id: 'projects', label: 'Projects', icon: 'folder' },
  { id: 'schedule', label: 'Schedule', icon: 'clock' },
  { id: 'models', label: 'Models', icon: 'cpu' }
]

function worktreeLabel(session: WorkspaceSession): string | null {
  const branch = session.worktree?.branch
  if (!branch) return null
  return branch.startsWith('vibecode2/') ? branch.slice('vibecode2/'.length) : branch
}

function ChatsList({
  state,
  now,
  query,
  onSelectSession,
  onBindProject,
  onForkSession,
  onTogglePin,
  onSetSessionsPinned,
  onRenameSession,
  onMoveSession,
  onDuplicateSession,
  onExportSession,
  onCopySession,
  onDeleteSession,
  onDeleteSessions,
  searchResults = []
}: Pick<
  SidebarProps,
  | 'state'
  | 'now'
  | 'query'
  | 'onSelectSession'
  | 'onBindProject'
  | 'onForkSession'
  | 'onTogglePin'
  | 'onSetSessionsPinned'
  | 'onRenameSession'
  | 'onMoveSession'
  | 'onDuplicateSession'
  | 'onExportSession'
  | 'onCopySession'
  | 'onDeleteSession'
  | 'onDeleteSessions'
  | 'searchResults'
>) {
  const sessions = filterSessions(sortSessions(state.sessions), query)
  const projectName = (id: string): string =>
    id === 'unbound' ? 'No folder' : state.projects.find((project) => project.id === id)?.name ?? ''
  const transcriptResults = query.trim().length >= 2 ? searchResults : []
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ sessionId: string; x: number; y: number; targets: string[] } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuSession = menu ? state.sessions.find((session) => session.id === menu.sessionId) ?? null : null
  const menuTargets = menu ? menu.targets.filter((id) => state.sessions.some((session) => session.id === id)) : []
  const batchMenu = menuTargets.length > 1
  const menuAllPinned =
    menuTargets.length > 0 && menuTargets.every((id) => Boolean(state.sessions.find((session) => session.id === id)?.pinned))

  // Selection only covers chats that still exist and the current search/filter view.
  useEffect(() => {
    setSelectedIds((current) => {
      if (current.size === 0) return current
      const live = new Set(state.sessions.map((session) => session.id))
      const next = new Set<string>()
      let changed = false
      for (const id of current) {
        if (live.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : current
    })
    setAnchorId((current) => (current && state.sessions.some((session) => session.id === current) ? current : null))
  }, [state.sessions])

  useEffect(() => {
    setSelectedIds(new Set())
    setAnchorId(null)
  }, [query])

  useEffect(() => {
    if (selectedIds.size === 0) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || menu) return
      setSelectedIds(new Set())
      setAnchorId(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedIds, menu])

  useEffect(() => {
    if (!menu) return
    const closeOutside = (event: PointerEvent): void => {
      if (menuRef.current?.contains(event.target as Node)) return
      setMenu(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(null)
    }
    const onScroll = (): void => setMenu(null)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [menu])

  const beginRename = (session: WorkspaceSession): void => {
    setRenameDraft(session.title)
    setRenamingId(session.id)
    setMenu(null)
  }

  const commitRename = (sessionId: string): void => {
    const next = renameDraft.replace(/\s+/g, ' ').trim()
    setRenamingId(null)
    if (next) onRenameSession(sessionId, next)
  }

  const handleSessionClick = (event: React.MouseEvent, sessionId: string): void => {
    if (event.shiftKey) {
      event.preventDefault()
      const ids = sessions.map((session) => session.id)
      const targetIndex = ids.indexOf(sessionId)
      if (targetIndex < 0) return
      const anchorIndex = anchorId ? ids.indexOf(anchorId) : -1
      if (anchorIndex < 0) {
        setSelectedIds(new Set([sessionId]))
        setAnchorId(sessionId)
        return
      }
      const [start, end] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
      setSelectedIds(new Set(ids.slice(start, end + 1)))
      return
    }
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      setSelectedIds((current) => {
        const next = new Set(current)
        if (next.has(sessionId)) next.delete(sessionId)
        else next.add(sessionId)
        return next
      })
      setAnchorId(sessionId)
      return
    }
    setSelectedIds(new Set())
    setAnchorId(sessionId)
    onSelectSession(sessionId)
  }

  const openMenu = (event: React.MouseEvent, sessionId: string): void => {
    event.preventDefault()
    event.stopPropagation()
    const selectedVisible = sessions.filter((session) => selectedIds.has(session.id)).map((session) => session.id)
    const targets = selectedIds.size > 1 && selectedIds.has(sessionId) && selectedVisible.length > 1 ? selectedVisible : [sessionId]
    if (targets.length === 1 && selectedIds.size > 0) {
      setSelectedIds(new Set())
      setAnchorId(sessionId)
    }
    setMoveMenuOpen(false)
    setMenu({ sessionId, x: event.clientX, y: event.clientY, targets })
  }

  const clearSelection = (): void => {
    setSelectedIds(new Set())
    setAnchorId(null)
  }

  return (
    <div className="vc-sidebar__list" data-testid="chats-list">
      <div className="vc-sidebar__list-head">
        <span className="vc-sidebar__eyebrow">
          {selectedIds.size > 0 ? `${selectedIds.size} selected` : query.trim() ? 'Search results' : 'Recents'}
        </span>
      </div>
      {transcriptResults.length > 0 ? (
        <ul className="vc-recents">
          {transcriptResults.map((result, index) => {
            const session = state.sessions.find((entry) => entry.id === result.sessionId)
            const active = result.sessionId === state.activeSessionId
            const meta = session ? projectName(session.projectId) || session.projectRoot : ''
            return (
              <li key={`${result.sessionId}:${result.blockId ?? index}`}>
                <button
                  type="button"
                  className={`vc-recent${active ? ' is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  data-testid="search-result"
                  data-session-id={result.sessionId}
                  title={`${result.title} · ${relativeTimeLabel(result.updatedAt, now)}`}
                  onClick={() => onSelectSession(result.sessionId, result.turnId)}
                >
                  <span className="vc-recent__glyph" aria-hidden="true">
                    <Icon name="search" size={14} />
                  </span>
                  <span className="vc-recent__body">
                    <span className="vc-recent__title">{result.title}</span>
                    <span className="vc-recent__meta-text">{result.snippet}</span>
                    {meta ? <span className="vc-recent__meta-text">{meta}</span> : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : sessions.length === 0 ? (
        <div className="vc-sidebar__empty">
          {state.projects.length === 0 ? (
            <>
              <p className="vc-sidebar__empty-text">Start a chat now, or bind a folder when you want file context.</p>
              <Button variant="ghost" size="sm" icon="folder-open" data-testid="sidebar-bind" onClick={onBindProject}>
                Bind folder
              </Button>
            </>
          ) : query.trim() ? (
            <p className="vc-sidebar__empty-text">No chats match “{query.trim()}”.</p>
          ) : (
            <p className="vc-sidebar__empty-text">Sessions you start will show up here.</p>
          )}
        </div>
      ) : (
        <ul className="vc-recents">
          {sessions.map((session) => {
            const active = session.id === state.activeSessionId
            const selected = selectedIds.has(session.id)
            const tree = worktreeLabel(session)
            const meta = [
              projectName(session.projectId) || session.projectRoot,
              tree ? `worktree ${tree}` : null,
              session.turns ? `${session.turns} ${session.turns === 1 ? 'turn' : 'turns'}` : null
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <li key={session.id}>
                <button
                  type="button"
                  className={`vc-recent${active ? ' is-active' : ''}${selected ? ' is-selected' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  data-testid="recent-session"
                  data-session-id={session.id}
                  data-pinned={session.pinned ? 'true' : 'false'}
                  data-selected={selected ? 'true' : 'false'}
                  title={`${session.title} · ${relativeTimeLabel(session.updatedAt, now)}`}
                  onClick={(event) => handleSessionClick(event, session.id)}
                  onContextMenu={(event) => openMenu(event, session.id)}
                >
                  <span className="vc-recent__glyph" aria-hidden="true">
                    <Icon name={session.pinned ? 'pin' : session.worktree ? 'git-branch' : 'chat'} size={15} />
                  </span>
                  <span className="vc-recent__body">
                    {renamingId === session.id ? (
                      <input
                        className="vc-recent__rename"
                        data-testid="session-rename-input"
                        value={renameDraft}
                        aria-label="Chat title"
                        maxLength={120}
                        autoFocus
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onBlur={() => commitRename(session.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            commitRename(session.id)
                          } else if (event.key === 'Escape') {
                            event.preventDefault()
                            setRenamingId(null)
                          }
                        }}
                      />
                    ) : (
                      <span className="vc-recent__title">{session.title}</span>
                    )}
                    <span className="vc-recent__meta-text">{meta}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {menu && menuSession ? (
        <div
          ref={menuRef}
          className="vc-menu vc-sidebar__context"
          role="menu"
          aria-label={batchMenu ? 'Selected chat actions' : 'Chat actions'}
          data-testid={batchMenu ? 'session-batch-menu' : 'session-context-menu'}
          style={{
            left: Math.max(8, Math.min(menu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 236)),
            top: Math.max(8, Math.min(menu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - (batchMenu ? 120 : moveMenuOpen ? 430 : 300)))
          }}
        >
          {batchMenu ? (
            <>
              <div className="vc-menu__title">{menuTargets.length} chats selected</div>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-batch-pin"
                onClick={() => {
                  const targets = [...menuTargets]
                  const pinned = !menuAllPinned
                  setMenu(null)
                  clearSelection()
                  onSetSessionsPinned(targets, pinned)
                }}
              >
                <Icon name="pin" size={14} />
                <span className="vc-menu__item-label">
                  {menuAllPinned ? `Unpin ${menuTargets.length} chats` : `Pin ${menuTargets.length} chats`}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item vc-sidebar__context-danger"
                data-testid="session-batch-delete"
                onClick={() => {
                  const targets = [...menuTargets]
                  setMenu(null)
                  clearSelection()
                  onDeleteSessions(targets)
                }}
              >
                <Icon name="trash" size={14} />
                <span className="vc-menu__item-label">Delete {menuTargets.length} chats</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-fork"
                onClick={() => {
                  setMenu(null)
                  onForkSession(menuSession.id)
                }}
              >
                <Icon name="git-branch" size={14} />
                <span className="vc-menu__item-label">Fork chat</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-pin"
                onClick={() => {
                  setMenu(null)
                  onTogglePin(menuSession.id)
                }}
              >
                <Icon name="pin" size={14} />
                <span className="vc-menu__item-label">{menuSession.pinned ? 'Unpin chat' : 'Pin chat'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-rename"
                onClick={() => beginRename(menuSession)}
              >
                <Icon name="pencil" size={14} />
                <span className="vc-menu__item-label">Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-duplicate"
                onClick={() => {
                  setMenu(null)
                  onDuplicateSession(menuSession.id)
                }}
              >
                <Icon name="copy" size={14} />
                <span className="vc-menu__item-label">Duplicate</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-move"
                aria-expanded={moveMenuOpen}
                onClick={() => setMoveMenuOpen((open) => !open)}
              >
                <Icon name="folder-open" size={14} />
                <span className="vc-menu__item-label">Move to folder…</span>
              </button>
              {moveMenuOpen ? (
                <div className="vc-menu__submenu" data-testid="session-move-menu">
                  {menuSession.projectId === 'unbound' ? null : (
                    <button
                      type="button"
                      role="menuitem"
                      className="vc-menu__item"
                      data-testid="session-move-target"
                      data-project-id="unbound"
                      onClick={() => {
                        setMenu(null)
                        setMoveMenuOpen(false)
                        onMoveSession?.(menuSession.id, 'unbound')
                      }}
                    >
                      <span className="vc-menu__item-label">No folder (private scratch)</span>
                    </button>
                  )}
                  {state.projects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      role="menuitem"
                      className="vc-menu__item"
                      data-testid="session-move-target"
                      data-project-id={project.id}
                      disabled={project.id === menuSession.projectId}
                      onClick={() => {
                        setMenu(null)
                        setMoveMenuOpen(false)
                        onMoveSession?.(menuSession.id, project.id)
                      }}
                    >
                      <Icon name="folder" size={14} />
                      <span className="vc-menu__item-label">{project.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-export"
                onClick={() => {
                  setMenu(null)
                  onExportSession(menuSession.id)
                }}
              >
                <Icon name="download" size={14} />
                <span className="vc-menu__item-label">Export as Markdown…</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item"
                data-testid="session-action-copy"
                onClick={() => {
                  setMenu(null)
                  onCopySession(menuSession.id)
                }}
              >
                <Icon name="copy" size={14} />
                <span className="vc-menu__item-label">Copy chat</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vc-menu__item vc-sidebar__context-danger"
                data-testid="session-action-delete"
                onClick={() => {
                  setMenu(null)
                  onDeleteSession(menuSession.id)
                }}
              >
                <Icon name="trash" size={14} />
                <span className="vc-menu__item-label">Delete chat</span>
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

function ProjectsList({
  state,
  query,
  binding,
  onBindProject,
  onRemoveProject,
  onSetActiveProject,
  onSetIsolation
}: Pick<SidebarProps, 'state' | 'query' | 'binding' | 'onBindProject' | 'onRemoveProject' | 'onSetActiveProject' | 'onSetIsolation'>) {
  const projects = filterProjects([...state.projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), query)
  return (
    <div className="vc-sidebar__list" data-testid="projects-list">
      <div className="vc-sidebar__list-head">
        <span className="vc-sidebar__eyebrow">Projects</span>
        <Button variant="ghost" size="sm" icon="folder-open" data-testid="bind-project" disabled={binding} onClick={onBindProject}>
          Bind folder…
        </Button>
      </div>
      {projects.length === 0 ? (
        <div className="vc-sidebar__empty">
          <p className="vc-sidebar__empty-text">
            {query.trim() ? `No projects match “${query.trim()}”.` : 'No folders bound yet. Each project is a folder on this Mac.'}
          </p>
        </div>
      ) : (
        <ul className="vc-projects">
          {projects.map((project: WorkspaceProject) => {
            const active = project.id === state.activeProjectId
            const git = project.gitRoot !== null
            return (
              <li key={project.id} className={`vc-project${active ? ' is-active' : ''}`} data-testid="project-row" data-project-id={project.id}>
                <button type="button" className="vc-project__main" onClick={() => onSetActiveProject(project.id)}>
                  <span className="vc-project__row">
                    <span className="vc-project__glyph" aria-hidden="true">
                      <Icon name="folder" size={14} />
                    </span>
                    <span className="vc-project__name">{project.name}</span>
                    {git ? (
                      <span className="vc-project__badge">
                        <Icon name="git-branch" size={11} />
                        {project.branch ?? 'git'}
                      </span>
                    ) : (
                      <span className="vc-project__badge vc-project__badge--plain">folder</span>
                    )}
                  </span>
                  <span className="vc-project__root" title={project.root}>
                    {project.root}
                  </span>
                </button>
                <div className="vc-project__controls">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={git ? project.isolateByDefault : false}
                    aria-label={`Isolate chats in worktrees — ${project.name}`}
                    className="vc-project__isolate"
                    data-testid="isolate-toggle"
                    disabled={!git}
                    title={git ? 'New chats get their own git worktree' : 'Worktree isolation needs a git project'}
                    onClick={() => onSetIsolation(project.id, !project.isolateByDefault)}
                  >
                    <span className="vc-project__isolate-track" aria-hidden="true">
                      <span className="vc-project__isolate-thumb" />
                    </span>
                    <span>Isolate chats</span>
                  </button>
                  <IconButton
                    icon="trash"
                    label="Remove project"
                    variant="ghost"
                    size="sm"
                    className="vc-project__remove"
                    data-testid="remove-project"
                    onClick={() => onRemoveProject(project.id)}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function ScheduleList({
  state,
  automations = [],
  onToggleAutomation,
  onRunAutomation,
  onOpenScheduleSettings
}: Pick<SidebarProps, 'state' | 'automations' | 'onToggleAutomation' | 'onRunAutomation' | 'onOpenScheduleSettings'>) {
  void state
  return (
    <div className="vc-sidebar__list" data-testid="schedule-list">
      <div className="vc-sidebar__list-head">
        <span className="vc-sidebar__eyebrow">Schedule</span>
        {onOpenScheduleSettings ? (
          <Button variant="ghost" size="sm" icon="settings" data-testid="open-schedule-settings" onClick={onOpenScheduleSettings}>
            Manage
          </Button>
        ) : null}
      </div>
      {automations.length === 0 ? (
        <div className="vc-sidebar__empty">
          <p className="vc-sidebar__empty-text">Scheduled prompts run while VibeCode2 is open.</p>
          {onOpenScheduleSettings ? (
            <Button variant="ghost" size="sm" icon="plus" onClick={onOpenScheduleSettings}>
              Add automation
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="vc-schedule">
          {automations.map((task) => (
            <li key={task.id} className="vc-schedule__item" data-testid="schedule-row" data-automation={task.id}>
              <div className="vc-schedule__body">
                <span className="vc-schedule__name">{task.name}</span>
                <span className="vc-schedule__meta">{scheduleLabel(task)}{task.lastRunAt ? ' · ran' : ''}</span>
              </div>
              <div className="vc-schedule__actions">
                <button
                  type="button"
                  className={`vc-schedule__toggle${task.enabled ? ' is-on' : ''}`}
                  role="switch"
                  aria-checked={task.enabled}
                  aria-label={`${task.enabled ? 'Disable' : 'Enable'} ${task.name}`}
                  onClick={() => onToggleAutomation?.(task.id, !task.enabled)}
                >
                  <span aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="vc-schedule__run"
                  title="Run now"
                  aria-label={`Run ${task.name} now`}
                  onClick={() => onRunAutomation?.(task)}
                >
                  <Icon name="bolt" size={13} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ModelsList({
  state,
  onDefaultBackend
}: Pick<SidebarProps, 'state' | 'onDefaultBackend'>) {
  const current = state.settings.backend
  return (
    <div className="vc-sidebar__list" data-testid="models-list">
      <div className="vc-sidebar__list-head">
        <span className="vc-sidebar__eyebrow">Current chat &amp; defaults</span>
      </div>
      {(['local', 'cloud'] as const).map((group) => {
        if (group === 'cloud' && state.settings.allowCloudProviders !== true) return null
        const choices = BACKEND_CHOICES.filter((choice) =>
          group === 'cloud' ? isCloudBackendKind(choice.kind) : !isCloudBackendKind(choice.kind)
        )
        return (
          <div className="vc-sidebar__provider-group" key={group}>
            <div className="vc-sidebar__list-head">
              <span className="vc-sidebar__eyebrow">{group === 'cloud' ? 'Cloud providers' : 'Local servers'}</span>
            </div>
            <ul className="vc-backends">
              {choices.map((choice) => {
                const active = current.kind === choice.kind
                const url =
                  choice.baseURL ??
                  (choice.kind === 'custom' ? (active ? current.baseURL : undefined) ?? CUSTOM_BASE_URL_DEFAULT : '')
                return (
                  <li key={choice.kind}>
                    <button
                      type="button"
                      className={`vc-backend${active ? ' is-active' : ''}`}
                      aria-pressed={active}
                      data-testid="backend-choice"
                      data-backend={choice.kind}
                      onClick={() => onDefaultBackend(choice.kind)}
                    >
                      <span className="vc-backend__row">
                        <span className="vc-backend__glyph" aria-hidden="true">
                          <Icon name="cpu" size={14} />
                        </span>
                        <span className="vc-backend__label">{choice.label}</span>
                        {active ? <Icon name="check" size={14} className="vc-backend__check" /> : null}
                      </span>
                      <span className="vc-backend__url">{url}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      <p className="vc-sidebar__note">Local servers or your own cloud API keys — stored on this Mac.</p>
    </div>
  )
}

export function Sidebar(props: SidebarProps) {
  const { state, section, onSection, query, onQuery, onOpenSettings, onNewChat, binding, onBindProject, searchResults, folded = false, onToggleFold } = props
  return (
    <aside className="vc-sidebar" data-testid="sidebar" aria-label="Workspace" data-folded={folded ? 'true' : 'false'}>
      <div className="vc-sidebar__top">
        <button
          type="button"
          className="vc-sidebar__fold"
          data-testid="sidebar-fold"
          aria-label={folded ? 'Show sidebar' : 'Hide sidebar'}
          title={folded ? 'Show sidebar' : 'Hide sidebar'}
          onClick={() => onToggleFold?.()}
        >
          <Icon name="sidebar" size={15} />
        </button>
      </div>

      <button
        type="button"
        className="vc-sidebar__new"
        data-testid="new-chat"
        title="Start a new chat"
        onClick={onNewChat}
      >
        <Icon name="plus" size={16} />
        <span>New chat</span>
      </button>

      <div className="vc-sidebar__search">
        <Icon name="search" size={15} />
        <input
          className="vc-sidebar__search-input"
          type="search"
          value={query}
          placeholder="Search chats and projects"
          aria-label="Search chats and projects"
          data-testid="sidebar-search"
          onChange={(event) => onQuery(event.target.value)}
        />
        {query ? (
          <button type="button" className="vc-sidebar__clear" aria-label="Clear search" onClick={() => onQuery('')}>
            <Icon name="close" size={12} />
          </button>
        ) : null}
      </div>

      <nav className="vc-sidebar__nav" role="tablist" aria-label="Sections">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            className={`vc-sidebar__tab${section === tab.id ? ' is-active' : ''}`}
            data-testid={`nav-${tab.id}`}
            onClick={() => onSection(tab.id)}
          >
            <Icon name={tab.icon} size={15} />
            <span>{tab.label}</span>
          </button>
        ))}
        <button type="button" className="vc-sidebar__tab vc-sidebar__tab--bind" onClick={onBindProject} disabled={binding}>
          <Icon name="folder-open" size={15} />
          <span>{binding ? 'Binding…' : 'Bind folder'}</span>
        </button>
      </nav>

      <div className="vc-sidebar__body" role="tabpanel" aria-label={section}>
        {section === 'chats' ? (
          <ChatsList {...props} searchResults={searchResults} />
        ) : section === 'projects' ? (
          <ProjectsList {...props} />
        ) : section === 'schedule' ? (
          <ScheduleList {...props} />
        ) : (
          <ModelsList {...props} />
        )}
      </div>

      <footer className="vc-sidebar__foot">
        <button
          type="button"
          className="vc-sidebar__account"
          data-testid="open-settings"
          title="Open settings"
          onClick={onOpenSettings}
        >
          <span className="vc-sidebar__avatar" aria-hidden="true">
            V
          </span>
          <span className="vc-sidebar__account-text">
            <span className="vc-sidebar__account-name">VibeCode2</span>
            <span className="vc-sidebar__store" title={state.storePath}>
              {state.persistent ? 'Personal workspace' : 'Store unavailable'}
            </span>
          </span>
          <Icon name="settings" size={14} className="vc-sidebar__account-chev" />
        </button>
      </footer>
    </aside>
  )
}
