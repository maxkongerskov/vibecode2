// Background jobs trigger and popover in the composer meta strip. Shows running
// in-app shell/subagent jobs with their command, output preview and a stop action.
import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '@modules/design-system'

export interface BackgroundJobView {
  id: string
  kind: string
  status: string
  command: string
  outputPreview: string
  exitCode?: number
  startedAt: string
  finishedAt?: string
  /** Fuller output returned by the sidecar (completed jobs keep this in history). */
  output?: string
}

export interface JobsButtonProps {
  jobs: BackgroundJobView[]
  onKill?(id: string): void
}

export function JobsButton({ jobs, onKill }: JobsButtonProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverId = useId()

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (jobs.length === 0) return null
  const running = jobs.filter((job) => job.status === 'running').length
  const label = `Background jobs: ${running} running of ${jobs.length}`
  return (
    <span className="vc-jobs" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="vc-jobs-trigger"
        data-testid="jobs-button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={popoverId}
        title={label}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="terminal" size={13} />
        <span>Jobs</span>
        {running > 0 ? <span className="vc-jobs__count">{running}</span> : null}
      </button>
      {open ? (
        <div id={popoverId} className="vc-jobs-popover" data-testid="jobs-popover" role="dialog" aria-label="Background jobs">
          <div className="vc-jobs-popover__head">
            <span>Background jobs</span>
            <span className="vc-jobs-popover__count">{running} running</span>
          </div>
          {jobs.map((job) => (
            <div className="vc-job" key={job.id} data-testid="job-row" data-status={job.status}>
              <div className="vc-job__head">
                <span className={`vc-job__dot vc-job__dot--${job.status}`} aria-hidden="true" />
                <span className="vc-job__kind">{job.kind}</span>
                <span className="vc-job__status">{job.status}</span>
                {job.status === 'running' && onKill ? (
                  <button
                    type="button"
                    className="vc-job__stop"
                    data-testid="job-stop"
                    onClick={() => onKill(job.id)}
                    aria-label={`Stop ${job.command}`}
                  >
                    Stop
                  </button>
                ) : null}
              </div>
              <div className="vc-job__command" title={job.command}>
                {job.command || job.id}
              </div>
              {job.output || job.outputPreview ? (
                <pre className="vc-job__output">{job.output || job.outputPreview}</pre>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </span>
  )
}
