// Checkpoint history sheet: lists per-turn file checkpoints with a diff preview against
// the current files, and restores a specific turn (or the latest) through the sidecar.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CheckpointInfo } from '@modules/protocol'
import { Badge, Button, Sheet, useToast } from '@modules/design-system'
import { DiffBlock } from '@modules/transcript'
import { buildCheckpointDiff } from './checkpoint-diff'
import type { DeskController } from './controller'

export interface CheckpointsPanelProps {
  open: boolean
  controller: DeskController
  onClose(): void
}

function formatStamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString()
}

function baseName(path: string): string {
  const index = path.lastIndexOf('/')
  return index >= 0 ? path.slice(index + 1) : path
}

export function CheckpointsPanel({ open, controller, onClose }: CheckpointsPanelProps) {
  const toast = useToast()
  const [checkpoints, setCheckpoints] = useState<CheckpointInfo[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const list = await controller.listCheckpoints()
      setCheckpoints(list)
      setSelectedId((current) =>
        current && list.some((entry) => entry.id === current) ? current : list[0]?.id ?? null
      )
    } catch {
      setError('Could not load file checkpoints.')
    } finally {
      setLoading(false)
    }
  }, [controller])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const selected = useMemo(
    () => checkpoints.find((entry) => entry.id === selectedId) ?? null,
    [checkpoints, selectedId]
  )

  const restore = async (): Promise<void> => {
    if (!selected || restoring) return
    setRestoring(true)
    try {
      const ok = await controller.restoreCheckpoint(selected.id)
      if (ok) {
        toast.push('Restored files from that checkpoint.', 'ok')
        await refresh()
        onClose()
      } else {
        const detail = controller.getSnapshot().lastError
        toast.push(detail ?? 'Could not restore the checkpoint.', 'err')
      }
    } finally {
      setRestoring(false)
    }
  }

  const changedFiles = selected?.files.filter((file) => file.changed) ?? []
  const unchangedFiles = selected?.files.filter((file) => !file.changed) ?? []

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Checkpoints"
      subtitle="Project-wide per-turn file snapshots. Restore files from a checkpoint; /undo or /rewind also rolls the latest chat turn back."
      width={700}
      footer={
        <div className="vc-checkpoints__foot">
          <span className="vc-checkpoints__meta">
            {selected ? `${selected.files.length} file${selected.files.length === 1 ? '' : 's'} · ${changedFiles.length} changed` : ''}
          </span>
          <span className="vc-checkpoints__spacer" />
          <Button size="sm" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            data-testid="checkpoint-restore"
            disabled={!selected || restoring}
            onClick={() => void restore()}
          >
            {restoring ? 'Restoring…' : 'Restore files'}
          </Button>
        </div>
      }
    >
      <div className="vc-checkpoints" data-testid="checkpoints-panel">
        {error ? <div className="vc-checkpoints__error" role="alert">{error}</div> : null}
        {loading && checkpoints.length === 0 ? (
          <p className="vc-checkpoints__empty">Loading checkpoints…</p>
        ) : null}
        {!loading && checkpoints.length === 0 ? (
          <p className="vc-checkpoints__empty" data-testid="checkpoints-empty">
            No file checkpoints for this project yet. Checkpoints appear after a turn edits files.
          </p>
        ) : null}
        {checkpoints.length > 0 ? (
          <div className="vc-checkpoints__body">
            <ul className="vc-checkpoints__list" role="listbox" aria-label="Checkpoint history">
              {checkpoints.map((checkpoint, index) => {
                const changed = checkpoint.files.filter((file) => file.changed).length
                return (
                  <li key={checkpoint.id}>
                    <button
                      type="button"
                      className={`vc-checkpoints__item${checkpoint.id === selectedId ? ' is-active' : ''}`}
                      data-testid="checkpoint-row"
                      data-checkpoint={checkpoint.id}
                      aria-selected={checkpoint.id === selectedId}
                      onClick={() => setSelectedId(checkpoint.id)}
                    >
                      <span className="vc-checkpoints__time">{formatStamp(checkpoint.createdAt)}</span>
                      <span className="vc-checkpoints__summary">
                        {index === 0 ? 'Latest · ' : ''}
                        {checkpoint.files.length} file{checkpoint.files.length === 1 ? '' : 's'}
                        {changed > 0 ? ` · ${changed} changed` : ''}
                      </span>
                      {checkpoint.restored ? <Badge tone="neutral">Restored</Badge> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
            <div className="vc-checkpoints__detail">
              {selected ? (
                <>
                  <div className="vc-checkpoints__detail-head">
                    <strong>{formatStamp(selected.createdAt)}</strong>
                    <span className="vc-checkpoints__meta">{selected.id}</span>
                  </div>
                  {changedFiles.length === 0 ? (
                    <p className="vc-checkpoints__empty" data-testid="checkpoint-no-diff">
                      Files already match this checkpoint.
                    </p>
                  ) : (
                    changedFiles.map((file) => {
                      const isAdded = !file.existed
                      const isDeleted = file.existed && !file.isDirectory && file.after === '' && file.changed
                      const status = file.isDirectory
                        ? 'directory'
                        : isAdded
                          ? 'created'
                          : isDeleted && file.after === '' && !file.before
                            ? 'deleted'
                            : 'modified'
                      return (
                        <div className="vc-checkpoints__file" key={file.path} data-testid="checkpoint-file">
                          <div className="vc-checkpoints__file-head">
                            <code title={file.path}>{baseName(file.path)}</code>
                            <Badge tone="neutral">{status}</Badge>
                          </div>
                          {file.skipped ? (
                            <p className="vc-checkpoints__empty">Binary or unreadable file — preview skipped.</p>
                          ) : (
                            <DiffBlock
                              path={baseName(file.path)}
                              text={buildCheckpointDiff(file.path, file.before, file.after)}
                            />
                          )}
                        </div>
                      )
                    })
                  )}
                  {unchangedFiles.length > 0 ? (
                    <details className="vc-checkpoints__unchanged">
                      <summary>{unchangedFiles.length} unchanged file{unchangedFiles.length === 1 ? '' : 's'}</summary>
                      <ul>
                        {unchangedFiles.map((file) => (
                          <li key={file.path}><code>{file.path}</code></li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}
