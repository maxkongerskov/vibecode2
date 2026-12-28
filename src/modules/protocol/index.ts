// protocol — shared by main and renderer. Public surface: this index only.
// protocol/v0 is the NDJSON contract between Electron main and the vibecode2-headless
// sidecar. Types in generated.ts and structs in sidecar/Sources/VibeCode2Protocol are
// both generated from protocol/v0/protocol.json (scripts/codegen-protocol.mjs).

export * from './generated'
export {
  encodeClientMessage,
  kindOf,
  NdjsonDecoder,
  parseClientLine,
  parseServerLine,
  ProtocolError,
  validateMessage,
  type MessageKind
} from './validate'
