import type { MockModel, MockReply } from '../../tests/helpers/mock-model'

export interface ScriptedBenchmarkTask {
  id: string
  files: Record<string, string>
  outputs?: string[]
  prompt: string
  script: MockReply[]
  verify(ctx: {
    root: string
    transcript: unknown[]
    offeredTools: string[]
    mock: Pick<MockModel, 'requests' | 'summaryRequests'>
    runs: Array<{ command: string; ok: boolean; output: string; exitCode?: number; superseded?: boolean }>
  }): void
}
export function createBenchmarkTasks(): ScriptedBenchmarkTask[]
export function toolReply(...calls: [string, string, Record<string, unknown>][]): MockReply
export function textReply(content: string): MockReply
