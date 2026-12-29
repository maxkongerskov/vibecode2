// MCP OAuth 2.0 + PKCE scaffold for HTTP/SSE servers. Discovers protected-resource /
// authorization-server metadata, performs dynamic client registration when offered, opens
// the system browser and captures the loopback callback, then stores tokens 0600 in the
// VibeCode2 store so main can inject Authorization headers into engine MCP configs.
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { ipcMain, shell, type BrowserWindow } from 'electron'

export interface McpOAuthToken {
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  tokenEndpoint?: string
  clientId?: string
}

interface StoreFile {
  tokens: Record<string, McpOAuthToken>
}

export interface McpOAuthOptions {
  storeDir: string
  getWindow(): BrowserWindow | null
  openExternal?: (url: string) => Promise<void>
}

export interface McpOAuthIpc {
  /** Returns a valid bearer header, refreshing an expired token first when possible. */
  authorizationHeader(serverId: string, url: string | undefined): Promise<string | null>
  dispose(): void
}

export function registerMcpOAuth(options: McpOAuthOptions): McpOAuthIpc {
  const file = join(options.storeDir, 'mcp-oauth.json')
  const key = (serverId: string, url: string | undefined): string => `${serverId}::${url ?? ''}`
  const load = (): StoreFile => {
    try {
      if (!existsSync(file)) return { tokens: {} }
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoreFile>
      return parsed.tokens && typeof parsed.tokens === 'object' ? { tokens: parsed.tokens } : { tokens: {} }
    } catch {
      return { tokens: {} }
    }
  }
  const save = (data: StoreFile): void => {
    mkdirSync(options.storeDir, { recursive: true })
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(file, 0o600)
    } catch {
      // best effort
    }
  }
  const open = options.openExternal ?? ((url: string) => shell.openExternal(url))

  const refreshes = new Map<string, Promise<McpOAuthToken | null>>()
  const tokenFresh = (token: McpOAuthToken): boolean => !token.expiresAt || Date.now() < token.expiresAt - 60_000

  const refreshToken = async (storeKey: string, token: McpOAuthToken): Promise<McpOAuthToken | null> => {
    if (!token.refreshToken || !token.tokenEndpoint) return null
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: token.refreshToken,
      ...(token.clientId ? { client_id: token.clientId } : {})
    })
    let response: Response | null = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        response = await fetch(token.tokenEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body
        })
        if (response.ok || (response.status >= 400 && response.status < 500)) break
      } catch {
        response = null
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 150))
    }
    if (!response || !response.ok) return null
    let payload: { access_token?: string; refresh_token?: string; expires_in?: number }
    try {
      payload = (await response.json()) as typeof payload
    } catch {
      return null
    }
    if (!payload.access_token) return null
    const next: McpOAuthToken = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? token.refreshToken,
      ...(typeof payload.expires_in === 'number' ? { expiresAt: Date.now() + payload.expires_in * 1000 } : {}),
      tokenEndpoint: token.tokenEndpoint,
      ...(token.clientId ? { clientId: token.clientId } : {})
    }
    const data = load()
    data.tokens[storeKey] = next
    save(data)
    return next
  }

  const authorizationHeader = async (serverId: string, url: string | undefined): Promise<string | null> => {
    const storeKey = key(serverId, url)
    const token = load().tokens[storeKey]
    if (!token) return null
    if (tokenFresh(token)) return `Bearer ${token.accessToken}`
    if (!token.refreshToken || !token.tokenEndpoint) return null
    let pending = refreshes.get(storeKey)
    if (!pending) {
      pending = refreshToken(storeKey, token).finally(() => {
        refreshes.delete(storeKey)
      })
      refreshes.set(storeKey, pending)
    }
    const refreshed = await pending
    return refreshed?.accessToken ? `Bearer ${refreshed.accessToken}` : null
  }

  let callbackContext: { redirectUri: string; clientId: string; verifier: string; tokenEndpoint: string } | null = null

  ipcMain.handle('mcp:oauth:status', (_event, rawId: unknown, rawUrl: unknown) => {
    const id = typeof rawId === 'string' ? rawId : ''
    const url = typeof rawUrl === 'string' ? rawUrl : undefined
    const token = load().tokens[key(id, url)]
    return {
      signedIn: Boolean(token && (tokenFresh(token) || Boolean(token.refreshToken))),
      expiresAt: token?.expiresAt ?? null,
      canRefresh: Boolean(token?.refreshToken && token?.tokenEndpoint)
    }
  })

  ipcMain.handle('mcp:oauth:begin', async (_event, rawId: unknown, rawUrl: unknown) => {
    const serverId = typeof rawId === 'string' ? rawId : ''
    const raw = typeof rawUrl === 'string' ? rawUrl.trim() : ''
    if (!serverId || !/^https?:\/\//i.test(raw)) return { ok: false, error: 'MCP OAuth needs an http(s) server URL.' }
    try {
      const resource = new URL(raw)
      let authMeta: { authorization_endpoint?: string; token_endpoint?: string; registration_endpoint?: string }
      try {
        const res = await fetch(`${resource.origin}/.well-known/oauth-authorization-server`)
        if (!res.ok) throw new Error('no metadata')
        authMeta = (await res.json()) as typeof authMeta
      } catch {
        try {
          const res = await fetch(`${resource.origin}/.well-known/oauth-protected-resource`)
          if (!res.ok) throw new Error('no metadata')
          const meta = (await res.json()) as { authorization_servers?: string[] }
          const server = meta.authorization_servers?.[0]
          if (!server) throw new Error('no authorization server')
          const res2 = await fetch(`${server.replace(/\/$/, '')}/.well-known/oauth-authorization-server`)
          authMeta = (await res2.json()) as typeof authMeta
        } catch {
          return { ok: false, error: 'Could not discover OAuth metadata for this MCP server.' }
        }
      }
      if (!authMeta.authorization_endpoint || !authMeta.token_endpoint) {
        return { ok: false, error: 'OAuth metadata is missing authorization/token endpoints.' }
      }
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const state = randomBytes(16).toString('hex')
      const callback = await new Promise<{ code: string } | { error: string }>((resolve) => {
        let settled = false
        const server = createServer((req, res) => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1')
          if (url.pathname !== '/callback') return
          const code = url.searchParams.get('code')
          const returnedState = url.searchParams.get('state')
          const error = url.searchParams.get('error')
          if (error || !code || returnedState !== state) {
            res.writeHead(400, { 'content-type': 'text/html' })
            res.end('<h1>VibeCode2 MCP sign-in failed</h1>')
            if (!settled) {
              settled = true
              resolve({ error: error ?? 'OAuth callback did not include a valid code.' })
            }
          } else {
            res.writeHead(200, { 'content-type': 'text/html' })
            res.end('<h1>VibeCode2 MCP signed in</h1><p>You can close this window.</p>')
            if (!settled) {
              settled = true
              resolve({ code })
            }
          }
          server.close()
        })
        server.on('error', (error) => {
          if (!settled) {
            settled = true
            resolve({ error: error.message })
          }
        })
        server.listen(0, '127.0.0.1', () => {
          const address = server.address()
          const port = typeof address === 'object' && address ? address.port : 0
          const redirectUri = `http://127.0.0.1:${port}/callback`
          void (async () => {
            let clientId = 'vibecode2'
            try {
              if (authMeta.registration_endpoint) {
                const reg = await fetch(authMeta.registration_endpoint!, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    client_name: 'VibeCode2',
                    redirect_uris: [redirectUri],
                    grant_types: ['authorization_code', 'refresh_token'],
                    response_types: ['code'],
                    token_endpoint_auth_method: 'none'
                  })
                })
                if (reg.ok) {
                  const regBody = (await reg.json()) as { client_id?: string }
                  if (regBody.client_id) clientId = regBody.client_id
                }
              }
            } catch {
              // fall back to the static client id
            }
            const authUrl = new URL(authMeta.authorization_endpoint!)
            authUrl.searchParams.set('response_type', 'code')
            authUrl.searchParams.set('client_id', clientId)
            authUrl.searchParams.set('redirect_uri', redirectUri)
            authUrl.searchParams.set('state', state)
            authUrl.searchParams.set('code_challenge', challenge)
            authUrl.searchParams.set('code_challenge_method', 'S256')
            callbackContext = { redirectUri, clientId, verifier, tokenEndpoint: authMeta.token_endpoint! }
            await open(authUrl.toString()).catch(() => undefined)
          })()
        })
      })
      if ('error' in callback) return { ok: false, error: callback.error }
      const ctx = callbackContext
      if (!ctx) return { ok: false, error: 'OAuth callback lost its session.' }
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: callback.code,
        redirect_uri: ctx.redirectUri,
        client_id: ctx.clientId,
        code_verifier: ctx.verifier
      })
      const tokenRes = await fetch(ctx.tokenEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body
      })
      if (!tokenRes.ok) return { ok: false, error: `Token exchange failed (HTTP ${tokenRes.status}).` }
      const tokenBody = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number }
      if (!tokenBody.access_token) return { ok: false, error: 'Token response did not include an access token.' }
      const data = load()
      data.tokens[key(serverId, raw)] = {
        accessToken: tokenBody.access_token,
        ...(tokenBody.refresh_token ? { refreshToken: tokenBody.refresh_token } : {}),
        ...(typeof tokenBody.expires_in === 'number' ? { expiresAt: Date.now() + tokenBody.expires_in * 1000 } : {}),
        tokenEndpoint: ctx.tokenEndpoint,
        clientId: ctx.clientId
      }
      save(data)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'MCP OAuth failed.' }
    }
  })

  return {
    authorizationHeader,
    dispose() {
      ipcMain.removeHandler('mcp:oauth:status')
      ipcMain.removeHandler('mcp:oauth:begin')
    }
  }
}
