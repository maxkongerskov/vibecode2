// design-system — shared by main and renderer. Public surface: this index only.
// Importing the module loads the faces (OFL, bundled locally — no network at runtime),
// the tokens, base bindings and primitive styles.

import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/wght-italic.css'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/instrument-sans/wght-italic.css'
import '@fontsource-variable/geist-mono'
import './tokens.css'
import './base.css'
import './primitives.css'
import './kitchen-sink.css'

export { Icon, type IconName, type IconProps } from './icons'
export {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  filterChipItems,
  IconButton,
  Input,
  Sheet,
  Switch,
  ToastProvider,
  Tooltip,
  useToast,
  type BadgeTone,
  type ButtonProps,
  type CardProps,
  type ChipItem,
  type ChipProps,
  type IconButtonProps,
  type InputProps,
  type SheetProps,
  type SwitchProps,
  type TooltipProps,
  type TooltipSide
} from './primitives'
export { KitchenSink } from './kitchen-sink'
