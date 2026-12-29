import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    removeHandler: (channel: string) => handlers.delete(channel)
  },
  shell: { openExternal: async () => undefined }
}))

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('MCP OAuth sign-in', () => {
  it('discovers metadata, completes PKCE in the browser callback and injects the bearer token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vibecode2-mcp-oauth-'))
    dirs.push(dir)
    const base = 'https://mcp.example.test'
    let tokenBody = ''
    const realFetch = globalThis.fetch.bind(globalThis)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init)
      if (url === `${base}/.well-known/oauth-authorization-server`) {
        return new Response(JSON.stringify({
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === `${base}/register`) {
        return new Response(JSON.stringify({ client_id: 'client-123' }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === `${base}/token`) {
        tokenBody = String(init?.body ?? '')
        return new Response(JSON.stringify({ access_token: 'access-abc', refresh_token: 'refresh-def', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('not found', { status: 404 })
    })
    const { registerMcpOAuth } = await import('../src/main/mcp-oauth')
    const ipc = registerMcpOAuth({
      storeDir: dir,
      getWindow: () => null,
      openExternal: async (url) => {
        const auth = new URL(url)
        expect(auth.searchParams.get('client_id')).toBe('client-123')
        expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
        const redirect = new URL(auth.searchParams.get('redirect_uri')!)
        redirect.searchParams.set('code', 'auth-code')
        redirect.searchParams.set('state', auth.searchParams.get('state')!)
        const callback = await realFetch(redirect)
        expect(callback.status).toBe(200)
      }
    })
    const begin = (await handlers.get('mcp:oauth:begin')!({} as never, 'remote', `${base}/mcp`)) as { ok: boolean; error?: string }
    expect(begin).toEqual({ ok: true })
    const body = new URLSearchParams(tokenBody)
    expect(body.get('code')).toBe('auth-code')
    expect(body.get('client_id')).toBe('client-123')
    expect(body.get('code_verifier')?.length).toBeGreaterThan(20)
    expect(ipc.authorizationHeader('remote', `${base}/mcp`)).toBe('Bearer access-abc')
    const status = handlers.get('mcp:oauth:status')!({} as never, 'remote', `${base}/mcp`) as { signedIn: boolean }
    expect(status.signedIn).toBe(true)
    fetchSpy.mockRestore()
    ipc.dispose()
  })
})
