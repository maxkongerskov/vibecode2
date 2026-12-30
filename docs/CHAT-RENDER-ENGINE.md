# Essential chat render engine

Before visual parity work, the chat surface now separates **data derivation** from
**presentation**. This is the stable core every future design iteration builds on.

## Layers

| Layer | File(s) | Responsibility |
|---|---|---|
| Event fold | `transcript/blocks.ts` | Protocol events → structurally shared blocks (user + attachment cards, thinking, assistant, tools, plan, approvals, patches, diff, info, footer, error) with stable ids while streaming. |
| Chat view model | `transcript/chat-view.ts` | Pure `buildChatView(state, view)` → turns → ordered render items. Handles hidden thinking, tool runs (including computer runs), footer placement/metadata and cancels. Stable keys; no React. |
| Work summary | `transcript/tool-summary.ts` + `file-changes.ts` | Concrete Claude-style summaries (`Read notes.txt`, `Edited notes.txt, ran 2 commands +5 −4`) and per-turn file-change stats/diffs/undo data. One scan for all turns. |
| Streaming cadence | `transcript/streamed-text.ts` | Pure `nextStreamedText` easing + `useSmoothText` rAF scheduler that stops when caught up; settles exact and honours reduced motion. |
| Scroll follow | `transcript/chat-scroll.ts` | `isNearBottom` / `pinToBottom` / `findTurnElement`; pins only while following, search jumps release the pin. |
| Renderer | `transcript/views.tsx` + block components | Memoised block components render the model; no grouping/stat derivation in JSX. |
| Presentation | `transcript.css` + tokens | Typography, spacing, colours and motion. |
| User attachments | `protocol/attachments.ts` + `composer` + `transcript/views.tsx` | Folder tiles on the input card and in the sent user row; model-facing folder expansion stays separate from display metadata (`UserBlock.attachments`). |

## Why this order

- Grouping and file cards no longer rescan/recompute in JSX on every streamed delta.
- Streaming text owns a single self-terminating rAF loop instead of restarting per delta.
- View policy stays data-neutral: Quiet/Standard/Verbose/Focus hide rows but never drop state.
- The model is pure and covered by `tests/chat-view.test.ts`, `tests/file-changes.test.ts`,
  `tests/streamed-text.test.ts` and `tests/transcript.test.ts`, so visual passes can move
  fast without breaking behaviour.
