# Claude Desktop chat-render patterns (from 24-minute reference recording, 2026-12-30)

Source: `~/Desktop/CleanShot 2026-12-30 at 5.09.13 PM.mp4` (24:49, 3044×2020, local
DeepSeek V4.1 Flash via Unsloth Studio, Bypass permissions, dark theme). Clean-room
notes — visual/behavioural patterns only, no assets or code copied.

## What the recording shows

### Chat surface
- One centred reading column; sidebar is a separate rail. No boxed cards around
  tool calls. User messages are soft right-aligned bubbles; assistant prose has no chrome.
- Tool work collapses to one muted line: `Edited notes.txt, ran 2 commands +10 −29 ›`.
- File edits produce a quiet, full-width **file-change card**:
  `[file] notes.txt  +2 −1` with hover/secondary **Undo**. This is the human-facing
  “code editing view” — review and undo, not an editor.
- Assistant code blocks are rounded dark panels with syntax colouring and a top-right
  copy icon (no language header bar); inline code is a subtle pill; links are underlined;
  tables are border-light with generous row padding.
- A quiet checklist card (task/todo) shows an intro line and circular status markers:
  spinner ring for active, check circle for done, dashed circle for pending. No progress
  bar, no badge pill, no strike-through.

### Thinking / activity status
- Thinking is surfaced as a quiet **status line** rather than a boxed card:
  animated three-dot indicator + elapsed timer + token count + state word
  (`••• 1m 6s · 1.4K tokens · Thinking`, or `Writing notes.txt 33s ›`,
  `Running a command 43s ›`, `Loading tools 21s ›`).
- While busy the composer is replaced by a queue affordance (`↵ to queue`) with a single
  neutral square **Stop** control; idle shows a coral filled **Send** square with arrow-up.
- Streamed prose is calm; the only motion is the dots, subtle cursor blink and gentle row
  entrances. No per-card bouncing or shimmering surfaces.

### Stream / scroll
- New messages enter with little to no translate; the transcript stays anchored to the
  bottom while the reader follows. Tool/task/file cards appear and collapse in place.

## Implemented in VibeCode2 (this pass)
- `file-changes.ts` + `FileChangeCard` in `transcript/views.tsx`: per-turn inline file
  cards with `+N −N`, expandable diff, hover **Undo** restoring that turn's checkpoint.
- Plan card restyled to the quiet checklist (circular markers, no strike-through, no
  badge pill, 1px progress hairline kept for the existing UX smoke).
- Code blocks: no header bar, visible top-right copy button, rounded quiet surface;
  inline code pill, underlined links, airier markdown tables.
- Composer: coral filled Send square; neutral filled Stop square with solid glyph.
- Streaming dots recoloured to the warm send accent; state line re-ordered to
  `dots · timer · tokens · state` and hides zero-token noise.

## Still open / later slices
- Claude Desktop did not show a diff review modal in this recording (Bypass permissions
  applied edits directly); our inline diff disclosure + Changes sheet remain the review
  path. A pending Ask-mode patch card could later adopt the same file-card header.
- Sidebar/project chrome and bottom environment strip are out of scope for this pass.
