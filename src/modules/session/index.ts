// session — renderer-only. The live session store (DeskController) and the gate desk
// view: one controller owns the state snapshot the desk renders (DIRECTION §7).

import './session.css'

export {
  DeskController,
  activeModel,
  capabilityOf,
  enrichModels,
  initialDeskState,
  modelLabel,
  modelSpec,
  type DeskConnectInput,
  type DeskConnection,
  type DeskControllerOptions,
  type DeskModel,
  type DeskSendResult,
  type DeskState,
  type DeskStatus
} from './controller'
export {
  BACKEND_CHOICES,
  CUSTOM_BASE_URL_DEFAULT,
  backendBaseURL,
  backendChoice,
  backendLabel,
  defaultBaseURL,
  parseDeskQuery,
  type BackendChoice,
  type DeskRouteConfig
} from './defaults'
export {
  windowBridge,
  type DeskBridge,
  type DeskCommand,
  type DeskCommandResult,
  type DeskExitInfo,
  type DeskProbe,
  type DeskProbedModel,
  type DeskStartInput,
  type DeskStartResult
} from './bridge'
export { DeskView, type DeskViewProps } from './DeskView'
