// Worktree review sheet (DIRECTION §7, PLAN Phase 6): slides from the right with the
// chat's worktree diff — per-file list, +/− totals, unified diff via the transcript's
// DiffBlock — and Merge into base / Discard worktree actions.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Icon, IconButton, Sheet } from '@modules/design-system'
import { type WorkspaceReview, type WorkspaceSession, type WorkspaceController } from '@modules/session'
import { DiffBlock } from '@modules/transcript'
import { splitDiffByFile } from './review-diff'

export interface ReviewSheetProps {
  controller: WorkspaceController
  session: WorkspaceSession
  onClose(): void
  onNotice(message: string, tone: 'ok' | 'err' | 'warn'): void
}

export function ReviewSheet({ controller, session, onClose, onNotice }: ReviewSheetProps) {
  const [review, setReview] = useState<WorkspaceReview | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<'merge' | 'discard' | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [reverting, setReverting] = useState<string | null>(null)
  const worktree = session.worktree

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const next = await controller.reviewWorktree(session.id)
      setReview(next)
    } finally {
      setLoading(false)
    }
  }, [controller, session.id])

  useEffect(() => {
    setConfirmDiscard(false)
    void refresh()
  }, [refresh])

  const chunks = useMemo(() => (review?.ok ? splitDiffByFile(review.diff) : []), [review])

  const merge = async (): Promise<void> => {
    if (acting) return
    setActing('merge')
    try {
      const result = await controller.mergeWorktree(session.id)
      if (result.ok) {
        onNotice(`Merged ${worktree?.branch ?? 'worktree'} into ${worktree?.base ?? 'base'}.`, 'ok')
        onClose()
      } else {
        onNotice(result.error ?? 'Could not merge the worktree.', 'err')
        await refresh()
      }
    } finally {
      setActing(null)
    }
  }

  const discard = async (): Promise<void> => {
    if (acting) return
    if (!confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    setActing('discard')
    try {
      const result = await controller.discardWorktree(session.id)
      if (result.ok) {
        onNotice('Worktree discarded.', 'ok')
        onClose()
      } else {
        onNotice(result.error ?? 'Could not discard the worktree.', 'err')
        await refresh()
      }
    } finally {
      setActing(null)
    }
  }

  const revertFile = async (path: string): Promise<void> => {
    if (reverting) return
    setReverting(path)
    try {
      const result = await controller.revertWorktreeFile(session.id, path)
      if (result.ok) onNotice(`Reverted ${path}.`, 'ok')
      else onNotice(result.error ?? `Could not revert ${path}.`, 'err')
      await refresh()
    } finally {
      setReverting(null)
    }
  }

  const ok = review?.ok === true
  const files = ok && review ? review.files : []

  return (
    <Sheet
      open
      onClose={onClose}
      title="Review worktree"
      subtitle={
        <span className="vc-review__subtitle">
          {worktree ? (
            <>
              <span className="vc-review__branch">
                <Icon name="git-branch" size={12} />
                {worktree.branch}
              </span>
              <span>from {worktree.base}</span>
            </>
          ) : (
            'This chat has no worktree.'
          )}
        </span>
      }
      width={640}
      footer={
        ok ? (
          <>
            <Button
              variant="danger"
              className="vc-review__discard"
              data-testid="review-discard"
              disabled={acting !== null}
              onClick={() => void discard()}
            >
              {acting === 'discard' ? 'Discarding…' : confirmDiscard ? 'Discard all changes?' : 'Discard worktree'}
            </Button>
            <Button
              variant="primary"
              icon="check"
              data-testid="review-merge"
              disabled={acting !== null}
              onClick={() => void merge()}
            >
              {acting === 'merge' ? 'Merging…' : 'Merge into base'}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="vc-review" data-testid="review-sheet" data-state={review === null ? 'loading' : ok ? 'ready' : 'error'}>
        {review === null || (loading && !review) ? (
          <p className="vc-review__loading">Reading the worktree…</p>
        ) : !review.ok ? (
          <div className="vc-review__error" role="alert" data-testid="review-error">
            <p>{review.error ?? 'Could not read the worktree.'}</p>
            <Button variant="ghost" size="sm" icon="refresh" onClick={() => void refresh()}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            <div className="vc-review__summary" data-testid="review-summary">
              <span className="vc-review__stat">
                <strong className="vc-num">{files.length}</strong> {files.length === 1 ? 'file' : 'files'} changed
              </span>
              <span className="vc-review__stat vc-review__stat--add vc-num">+{review.additions}</span>
              <span className="vc-review__stat vc-review__stat--del vc-num">−{review.deletions}</span>
              {review.head ? <span className="vc-review__head">head {review.head}</span> : null}
              <span className="vc-review__spacer" />
              <IconButton icon="refresh" label="Refresh diff" size="sm" disabled={loading} onClick={() => void refresh()} />
            </div>

            {files.length === 0 ? (
              <p className="vc-review__clean" data-testid="review-clean">
                No changes yet — the worktree matches {worktree?.base ?? 'the base branch'}.
              </p>
            ) : (
              <>
                <ul className="vc-review__files" data-testid="review-files">
                  {files.map((file) => (
                    <li key={file.path} className="vc-review__file" data-testid="review-file" data-path={file.path}>
                      <span className={`vc-review__status vc-review__status--${file.status.toLowerCase()}`}>{file.status}</span>
                      <span className="vc-review__file-path">{file.path}</span>
                      <span className="vc-review__file-stat vc-num">
                        <span className="vc-review__stat--add">+{file.additions}</span>{' '}
                        <span className="vc-review__stat--del">−{file.deletions}</span>
                      </span>
                      <button
                        type="button"
                        className="vc-review__revert"
                        data-testid="review-revert-file"
                        data-path={file.path}
                        disabled={reverting !== null || acting !== null}
                        title={`Revert ${file.path} to HEAD`}
                        onClick={() => void revertFile(file.path)}
                      >
                        {reverting === file.path ? 'Reverting…' : 'Revert'}
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="vc-review__diff" data-testid="review-diff">
                  {chunks.map((chunk) => (
                    <DiffBlock key={chunk.path} path={chunk.path} text={chunk.text} />
                  ))}
                  {review.truncated ? (
                    <p className="vc-review__note">The diff is long — showing the first part.</p>
                  ) : null}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
