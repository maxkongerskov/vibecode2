// design-system — shared by main and renderer. Public surface: this index only.
// Importing the module loads the faces (OFL, bundled locally — no network at runtime)
// and the tokens. Primitives arrive in Phase 2 on top of these tokens.

import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/wght-italic.css'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/instrument-sans/wght-italic.css'
import '@fontsource-variable/geist-mono'
import './tokens.css'
import './base.css'

export {}
