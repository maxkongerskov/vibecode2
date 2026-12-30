export function parseSidecar(transcript: unknown[]): {
  assistantText: string
  runs: { command: string; ok: boolean; exitCode?: number; superseded?: boolean; output: string }[]
  results: { id: string; name: string; isError: boolean; content: string; arguments: string; shellExitCode?: number; completed: boolean }[]
  steps: number
  toolCalls: number
  toolErrors: number
  tokensInput: number
  tokensOutput: number
  errors: string[]
}
