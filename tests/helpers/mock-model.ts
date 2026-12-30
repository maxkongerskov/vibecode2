// Scripted OpenAI-compatible mock backend: serves /v1/models and streams one scripted
// chat.completion SSE response per /v1/chat/completions request. Stands in for a local
// model server so protocol round-trip tests never touch the network or a real model.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Socket } from 'node:net'

export interface MockToolCall {
  id: string
  name: string
  arguments: string
  /** Tool-call chunk index for multi-call replies (default 0). */
  index?: number
}

export interface MockChunk {
  content?: string
  reasoning?: string
  toolCall?: MockToolCall
  /** finish_reason on this chunk ("stop", "tool_calls", …). */
  finish?: string
  usage?: { prompt: number; completion: number }
  /** Pause before writing this chunk. */
  delayMs?: number
}

export interface MockReply {
  /** Non-2xx status: reply with `body` instead of a stream (error fixtures). */
  status?: number
  body?: string
  chunks?: MockChunk[]
  /** Leave the SSE response open after the chunks (no [DONE]) — for cancel tests. */
  holdOpen?: boolean
}

export interface MockRequest {
  method: string
  path: string
  body: unknown
  /** False when the mock wants a key and this request did not carry it. */
  authorized: boolean
}

export interface MockOptions {
  /**
   * When set, every request must carry `Authorization: Bearer <apiKey>` or get the same 401
   * Studio sends (`Not authenticated`). This is how a keyed backend behaves on /v1/*.
   */
  apiKey?: string
}

export interface MockModel {
  /** Base URL including /v1 — pass verbatim as backend.baseURL. */
  url: string
  /** POST /v1/chat/completions requests, in order (background compaction summaries excluded). */
  requests: MockRequest[]
  /** Background compaction summary requests (identified by the sidecar marker). */
  summaryRequests: MockRequest[]
  /** How many GET /v1/models probes the server has answered (with the key, when one is set). */
  readonly modelProbes: number
  /** How many requests were turned away with 401 for a missing or wrong key. */
  readonly refused: number
  close(): Promise<void>
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part))
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function chunkJson(modelId: string, chunk: MockChunk): Record<string, unknown> {
  const delta: Record<string, unknown> = {}
  if (chunk.content !== undefined) delta.content = chunk.content
  if (chunk.reasoning !== undefined) delta.reasoning_content = chunk.reasoning
  if (chunk.toolCall) {
    delta.tool_calls = [
      {
        index: chunk.toolCall.index ?? 0,
        id: chunk.toolCall.id,
        type: 'function',
        function: { name: chunk.toolCall.name, arguments: chunk.toolCall.arguments }
      }
    ]
  }
  return {
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    created: 0,
    model: modelId,
    choices: [{ index: 0, delta, finish_reason: chunk.finish ?? null }]
  }
}

function usageJson(modelId: string, usage: { prompt: number; completion: number }): Record<string, unknown> {
  return {
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    created: 0,
    model: modelId,
    choices: [],
    usage: { prompt_tokens: usage.prompt, completion_tokens: usage.completion, total_tokens: usage.prompt + usage.completion }
  }
}

export const COMPACTION_SUMMARY_MARKER = '[vibecode2-compaction-summary]'
const COMPACTION_SUMMARY_REPLY =
  '1. Primary Request and Intent:\n   Mock summary of earlier conversation.\n\n8. Current Work:\n   Continue from the most recent request.'

export async function startMockModel(modelId: string, script: MockReply[], options: MockOptions = {}): Promise<MockModel> {
  const requests: MockRequest[] = []
  const summaryRequests: MockRequest[] = []
  const sockets = new Set<Socket>()
  let nextReply = 0
  let modelProbes = 0
  let refused = 0
  const expected = options.apiKey === undefined ? undefined : `Bearer ${options.apiKey}`

  const writeSse = (res: ServerResponse, payload: unknown): void => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = req.url ?? ''
      const authorized = expected === undefined || req.headers.authorization === expected
      if (!authorized) {
        refused += 1
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Not authenticated', type: 'authentication_error' } }))
        return
      }
      if (req.method === 'GET' && path === '/v1/models') {
        modelProbes += 1
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: modelId, object: 'model', created: 0, owned_by: 'mock' }] }))
        return
      }
      if (req.method === 'POST' && path === '/v1/chat/completions') {
        const raw = await readBody(req)
        let body: unknown = raw
        try {
          body = JSON.parse(raw)
        } catch {
          // keep raw text for diagnostics
        }
        const isSummary = raw.includes(COMPACTION_SUMMARY_MARKER)
        if (isSummary) {
          summaryRequests.push({ method: req.method, path, body, authorized })
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive'
          })
          writeSse(res, { ...chunkJson(modelId, { content: COMPACTION_SUMMARY_REPLY }), choices: [{ index: 0, delta: { content: COMPACTION_SUMMARY_REPLY }, finish_reason: null }] })
          writeSse(res, { id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 0, model: modelId, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }
        requests.push({ method: req.method, path, body, authorized })
        const reply = script[nextReply]
        nextReply += 1
        if (!reply) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'mock script exhausted' } }))
          return
        }
        if (reply.status !== undefined) {
          res.writeHead(reply.status, { 'Content-Type': 'application/json' })
          res.end(reply.body ?? '')
          return
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        })
        for (const chunk of reply.chunks ?? []) {
          if (chunk.delayMs) await sleep(chunk.delayMs)
          if (res.writableEnded || res.destroyed) return
          if (chunk.usage) {
            writeSse(res, usageJson(modelId, chunk.usage))
          } else {
            writeSse(res, chunkJson(modelId, chunk))
          }
        }
        if (reply.holdOpen) return
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `mock has no route ${req.method} ${path}` } }))
    })()
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    summaryRequests,
    get modelProbes() {
      return modelProbes
    },
    get refused() {
      return refused
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      })
  }
}
