// Fixture gallery — the Phase 3 gate surface (#/gallery). Replays recorded sidecar
// transcripts through the real block reducer and renderer; nothing here is mock markup.
import { useCallback, useMemo, useState } from 'react'
import { Chip } from '@modules/design-system'
import type { ApprovalDecision, EventMessage } from '@modules/protocol'
import {
  answerQuestion,
  decideApproval,
  emptyTranscript,
  replayEvents,
  type TranscriptState,
  type Verbosity
} from './blocks'
import { Transcript } from './views'

export interface GalleryFixture {
  id: string
  title: string
  events: EventMessage[]
}

export interface GalleryProps {
  fixtures: GalleryFixture[]
  initialFixture?: string
  initialVerbosity?: Verbosity
  initialFocus?: boolean
}

/** Deterministic replay clock: 700 ms between events, so durations are stable in fixtures. */
const REPLAY_STEP_MS = 700

const VERBOSITIES: Verbosity[] = ['quiet', 'standard', 'verbose']
const VERBOSITY_LABEL: Record<Verbosity, string> = { quiet: 'Quiet', standard: 'Standard', verbose: 'Verbose' }

export function Gallery({ fixtures, initialFixture, initialVerbosity = 'standard', initialFocus = false }: GalleryProps) {
  const [fixtureId, setFixtureId] = useState(initialFixture ?? fixtures[0]?.id ?? '')
  const [verbose, setVerbose] = useState<Verbosity>(initialVerbosity)
  const [focus, setFocus] = useState(initialFocus)
  const [states, setStates] = useState<Record<string, TranscriptState>>(() =>
    Object.fromEntries(
      fixtures.map((fixture) => [fixture.id, replayEvents(fixture.events, (_event, index) => index * REPLAY_STEP_MS)])
    )
  )

  const state = states[fixtureId] ?? emptyTranscript()
  const fixture = fixtures.find((entry) => entry.id === fixtureId)

  const update = useCallback(
    (transform: (current: TranscriptState) => TranscriptState) => {
      setStates((previous) => ({ ...previous, [fixtureId]: transform(previous[fixtureId] ?? emptyTranscript()) }))
    },
    [fixtureId]
  )

  const onAnswer = useCallback(
    (questionId: string, answer: string) => update((current) => answerQuestion(current, questionId, answer)),
    [update]
  )
  const onDecideApproval = useCallback(
    (requestId: string, decision: ApprovalDecision) => update((current) => decideApproval(current, requestId, decision)),
    [update]
  )

  const view = useMemo(() => ({ verbose, focus }), [verbose, focus])

  return (
    <div
      className="vc-gallery"
      data-testid="gallery"
      data-fixture={fixtureId}
      data-verbosity={verbose}
      data-focus={focus ? 'on' : 'off'}
    >
      <header className="vc-gallery__bar">
        <span className="vc-gallery__title">Transcript gallery</span>
        <div className="vc-gallery__fixtures" role="group" aria-label="Fixture">
          {fixtures.map((entry) => (
            <Chip
              key={entry.id}
              label={entry.title}
              active={entry.id === fixtureId}
              onClick={() => setFixtureId(entry.id)}
            />
          ))}
        </div>
        <span className="vc-gallery__spacer" />
        <Chip
          label="Verbose"
          value={VERBOSITY_LABEL[verbose]}
          ariaLabel={`Verbose: ${VERBOSITY_LABEL[verbose]}`}
          align="right"
          items={VERBOSITIES.map((level) => ({
            id: level,
            label: VERBOSITY_LABEL[level],
            selected: level === verbose,
            onSelect: () => setVerbose(level)
          }))}
        />
        <Chip icon="focus" label="Focus" active={focus} onClick={() => setFocus((value) => !value)} />
      </header>
      <div className="vc-gallery__stage">
        <Transcript
          state={state}
          view={view}
          onAnswer={onAnswer}
          onDecideApproval={onDecideApproval}
          empty={fixture ? 'This fixture has no events yet.' : 'No fixture selected.'}
        />
      </div>
    </div>
  )
}
