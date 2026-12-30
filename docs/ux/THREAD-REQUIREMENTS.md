# Thread UX Requirements

Selected direction: **Thread** (from Astra's three concepts, secured in
`docs/ux/astra-2026-12-30/`).

## Required changes

1. **Dark theme ASAP** — first-class, not light-only; both themes must be first-class in the
   app shell and the Thread implementation.
   - Acceptance: dark theme is complete across shell, transcript, composer, approvals,
     review disclosure, context popover, sidebar, activity panel, Schedule tab; theme
     switch persists; contrast and reduced-motion remain valid.
2. **Review changes via down arrow** — replace the review-changes card with a Claude
   Desktop-style **down-arrow disclosure** control.
   - Acceptance: collapsed by default; arrow expands/collapses inline; keyboard accessible;
     pending changes/approvals remain visible; no floating review card.
3. **Timestamps on hover only** — hide timestamps above answers; show them only when
   hovering an answer, placed **under** the answer (Claude Desktop thread style).
   - Acceptance: no resting timestamp clutter; hover/focus reveals timestamp below the
     answer; touch/keyboard access does not lose the timestamp entirely.
4. **Schedule tab** — top-level tab for scheduled tasks/automations.
   - Acceptance: Schedule appears alongside primary navigation, lists/edits existing
     automations, persists to the store, and keeps calm empty/active states.
5. **Activity panel** — top-right **hamburger menu** opening a Claude Desktop-style
   activity panel.
   - Acceptance: hamburger is in the top-right chrome; opens/closes with mouse + keyboard;
     shows jobs/tool activity/status without crowding the resting thread.
6. **Sidebar panel** — Claude Desktop **one-to-one** sidebar panel.
   - Acceptance: matches Claude Desktop's sidebar structure/hierarchy in VibeCode2's own
     Warm Instrument tokens; chat/project navigation, search, New chat, Settings; collapsible.
7. **Context meter popover** — clicking the circular context meter opens a **pop-up
   above it** with all relevant context details, never a new landing page.
   - Acceptance: anchored popover above the meter; shows context window usage, prompt/
     completion tokens, compaction/last-request details; closes on outside click/Escape;
     keyboard accessible; does not navigate.

## Review status
- Requirements gathered from user review on 2026-12-30 while Astra's prototype was in progress.
- Source prototype snapshot: `docs/ux/astra-2026-12-30/VibeCode2-UX-Concepts.html` and
  `VibeCode2-Thread.html`.
