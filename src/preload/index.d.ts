export interface VibeBridge {
  readonly platform: string
}

declare global {
  interface Window {
    vibe: VibeBridge
  }
}

export {}
