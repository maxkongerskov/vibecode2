// composer — renderer-only. The composer surface (DIRECTION §7): multiline input,
// Return send / Shift-Return newline, ⌘. stop, queue bar, attachment/mention
// affordances, model menu with capability summaries, and the Think / Verbose / Focus /
// Permission mode chips.

import './composer.css'

export {
  Composer,
  contextLabel,
  modelDescription,
  type ComposerModel,
  type ComposerProps,
  type ConnectionView
} from './Composer'
