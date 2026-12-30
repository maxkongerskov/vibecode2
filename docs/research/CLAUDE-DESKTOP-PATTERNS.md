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

### Thinking / activity status (frame-by-frame from 06:50–07:00)
- Thinking is surfaced as one quiet **status line** in the transcript column, above the
  composer: coral indicator + action/timer + small `›` chevron
  (`Writing notes.txt 33s ›`, `Running a command 43s ›`, `Thinking 53s ›`,
  sometimes `1m 6s · 1.4K tokens · Thinking`).
- The indicator is not static dots: sampled at 5 fps it starts as three coral dots, merges
  through a comma into an outlined loop/spark glyph for ~6 s, then returns to dots
  (cycle ≈ 8.8 s). Exact keyframes are approximated in `stream-dots.css` with the same
  3-dot markup plus a `.vc-stream-spark` SVG layer.
- The status text has a slow **shimmer sweep**: measured luminance over horizontal bins
  shows a highlight moving left→right every ~3 s (base grey → near ink → grey); applied
  via background-clip:text in `instrument.css`.
- While busy the composer is replaced by a queue affordance (`↵ to queue`) with a single
  neutral filled **Stop** square; idle shows a coral filled **Send** square with arrow-up.
- Streamed prose is calm; the only motion is the indicator, shimmer sweep, subtle cursor
  blink and gentle row entrances. No per-card bouncing or boxed shimmer surfaces.

### Folder attachments into the input card → transcript
Source: `~/Library/Application Support/CleanShot/media/media_XYXPddq5eD/CleanShot 2026-12-30 at 7.44.01 PM.mp4`
(20.65 s, same 3044×2020 session).
- A dropped folder becomes a large rounded **tile inside the composer**, above the draft
  text: outline folder glyph on the left, folder name in ink, and its parent location as a
  muted second line (`Claude Desktop Demo` / `Desktop`). The composer grows around it; the
  tile has a lighter quiet surface than the input card (`#303030` on `#2A2A2A`).
- On send, the **same tile is injected into the chat render** above the right-aligned user
  bubble (`Claude Desktop Demo` / `~/Desktop` above the `inspect this` bubble). The
  expanded folder listing is what the model receives; the transcript shows only the
  friendly attachment card, not the raw injected context.
- The tile belongs to the turn's user block, so it survives transcript persistence and
  queued follow-ups carry their own cards.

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
- Folder attachments: composer renders a Claude-style rounded folder tile (folder icon,
  name, compact parent location); `user.message` accepts optional `attachments` display
  metadata and echoes it on `message.user`; `UserBlock.attachments` drives the same card
  above the sent user bubble (home-relative location like `~/Desktop`) and pending queued
  rows. `expandDroppedFolder` content still travels only in the model-facing prompt text.

## Still open / later slices
- Claude Desktop did not show a diff review modal in this recording (Bypass permissions
  applied edits directly); our inline diff disclosure + Changes sheet remain the review
  path. A pending Ask-mode patch card could later adopt the same file-card header.
- Sidebar/project chrome and bottom environment strip are out of scope for this pass.
