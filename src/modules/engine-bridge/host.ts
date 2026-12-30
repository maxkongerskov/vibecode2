// EngineHost — the main-process owner of one sidecar session. It spawns the sidecar,
// opens the session with the composer's modes (permission + Think effort), turns
// renderer commands into protocol/v0 requests, and forwards events back.
import type {
  ApprovalDecision,
  BackendConfig,
  BackendKind,
  EngineReport,
  EngineSettings,
  ExecutionMode,
  ModelSpec,
  PatchDecision,
  PermissionRule,
  ServerMessage,
  CapabilitiesReply,
  CheckpointInfo,
  SessionStartedReply,
  ThinkingEffort,
  TurnAcceptedReply,
  UserAttachment
} from '@modules/protocol'
import { SidecarChannel } from './sidecar'
import { probeModels, type ModelsProbe } from './models'
import { createSandboxRuntime, type SandboxRuntime, type SandboxRuntimeOptions } from './sandbox'

export interface EngineStartInput {
  sessionId: string
  projectRoot: string
  backend: BackendConfig
  model: ModelSpec
  permission: ExecutionMode
  /** Per-session sandbox override; undefined uses the live workspace setting. */
  sandbox?: boolean
  effort?: ThinkingEffort
  /** Project permission rules materialised by the sidecar for this session (Phase 7). */
  rules?: PermissionRule[]
  /** Tools, hooks, skills, MCP, memory and browsing the desk wants this session to run with (Phase 8). */
  engine?: EngineSettings
  /** Exact AgentCore ChatMessage JSON restored from the previous launch (Phase 6 resume). */
  history?: string
  /** Main checkout this session branched from, when it runs in an isolated worktree. */
  mainCheckout?: string | null
  /** Chat/workspace session id used to keep independent engine sessions apart. */
  chatKey?: string
}

export interface EngineStartResult {
  ok: boolean
  sessionId?: string
  thinkingSupported?: boolean
  resumableTurnId?: string
  code?: string
  message?: string
}

export type EngineCommand = (
  | { type: 'user.message'; text: string; displayText?: string; images?: string[]; attachments?: UserAttachment[] }
  | { type: 'user.steer'; text: string }
  | { type: 'turn.resume'; turnId: string }
  | { type: 'mode.set'; permission?: ExecutionMode; effort?: ThinkingEffort }
  | { type: 'model.set'; model?: ModelSpec; backend?: BackendConfig }
  | { type: 'approval.decision'; requestId: string; decision: ApprovalDecision }
  | { type: 'question.answer'; requestId: string; answer: string }
  | { type: 'patch.decision'; requestId: string; decision: PatchDecision }
  | { type: 'permissions.set'; rules: PermissionRule[] }
  | { type: 'capabilities.inspect' }
  | { type: 'settings.update'; settings: EngineSettings }
  | { type: 'context.compact'; focus?: string }
  | { type: 'checkpoint.list' }
  | { type: 'checkpoint.restore'; turnId?: string; rewind?: boolean }
  | { type: 'jobs.list' }
  | { type: 'jobs.kill'; taskId: string }
  | { type: 'cancel' }
  | { type: 'close' }
) & { chatKey?: string }

export interface EngineCommandResult {
  ok: boolean
  code?: string
  message?: string
  turnId?: string
  /** What the session can see now — answered by capabilities.inspect and settings.update. */
  report?: EngineReport
  /** Running background jobs — answered by jobs.list. */
  jobs?: Array<{ id: string; kind: string; status: string; command: string; outputPreview: string; exitCode?: number; startedAt: string; finishedAt?: string }>
  /** File checkpoints for this project — answered by checkpoint.list. */
  checkpoints?: CheckpointInfo[]
}

export interface EngineHostOptions {
  binaryPath: string
  clientName?: string
  clientVersion: string
  /** Sandboxed spawn configuration. Tests can inject a no-op runtime. */
  sandbox?: SandboxRuntimeOptions
  sandboxRuntime?: SandboxRuntime
  /** Optional live switch; false launches the sidecar without Seatbelt. */
  sandboxEnabled?: () => boolean
  /** Protocol events (kind 'event') in arrival order. */
  onEvent(message: ServerMessage): void
  /** The sidecar exited (finished session close is not reported here). */
  onExit?(info: { code: number | null; signal: string | null; stderr: string; reason?: string }): void
}

export class EngineHost {
  private channel: SidecarChannel | null = null
  private sessionId: string | null = null
  private resumableTurnId: string | undefined
  private sandbox: SandboxRuntime | null = null
  private launchCleanup: (() => void) | null = null
  private pendingWorkdir: string | null = null
  private pendingMainCheckout: string | null = null
  private pendingSandbox: boolean | null = null
  private startChain: Promise<unknown> = Promise.resolve()
  private pending = 0
  private activeTurn = false

  constructor(private readonly options: EngineHostOptions) {}

  get hasSession(): boolean {
    return this.channel?.running === true && this.sessionId !== null
  }

  get idle(): boolean { return this.pending === 0 && !this.activeTurn }

  interruptForTest(): void { this.channel?.interruptForTest() }

  private releaseLaunch(): void {
    this.launchCleanup?.()
    this.launchCleanup = null
  }

  private releaseSandbox(): void {
    this.releaseLaunch()
    // An injected runtime belongs to its caller (the pool/tests own its lifetime).
    if (this.options.sandboxRuntime) return
    this.sandbox?.dispose()
    this.sandbox = null
  }

  private ensureChannel(): SidecarChannel {
    if (this.channel?.running) return this.channel
    let spawnOptions: { executable?: string; args?: string[]; env?: NodeJS.ProcessEnv } = {}
    const sandboxActive = this.pendingSandbox
      ?? (this.options.sandboxEnabled ? this.options.sandboxEnabled() : true)
    if ((this.options.sandboxRuntime || this.options.sandbox) && sandboxActive) {
      // A new start gets a fresh profile for the (possibly new) working root.
      this.releaseSandbox()
      this.sandbox = this.options.sandboxRuntime ?? createSandboxRuntime(this.options.sandbox!)
      const launch = this.sandbox.launch({
        workdir: this.pendingWorkdir ?? process.cwd(),
        mainCheckout: this.pendingMainCheckout ?? null,
        engineHome: this.sandbox.directory,
        storeDir: this.options.sandbox?.storeDir ?? this.sandbox.directory
      })
      // Seatbelt wraps the sidecar binary: sandbox-exec -f <profile> <binary>.
      spawnOptions = launch.executable
        ? { executable: launch.executable, args: [...launch.args, this.options.binaryPath], env: launch.env }
        : { env: launch.env }
      this.launchCleanup = launch.cleanup
    }
    if (!sandboxActive) {
      const storeDir = this.options.sandbox?.storeDir
      if (storeDir) {
        spawnOptions = {
          env: {
            ...process.env,
            VIBECODE2_ENGINE_HOME: `${storeDir}/engine`,
            VIBECODE2_STORE_DIR: storeDir,
            CFFIXED_USER_HOME: `${storeDir}/engine`,
            VIBECODER_SHELL_SEATBELT: '0',
            VIBECODE2_SESSION_SANDBOX: '0',
            VIBECODE2_SANDBOX_DISABLED: '1'
          }
        }
      }
    }
    const channel = new SidecarChannel({
      binaryPath: this.options.binaryPath,
      ...spawnOptions,
      clientName: this.options.clientName ?? 'VibeCode2',
      clientVersion: this.options.clientVersion,
      onEvent: (message) => {
        if (this.channel !== channel) return
        if (message.type === 'turn.started') this.activeTurn = true
        if (message.type === 'turn.finished') this.activeTurn = false
        this.options.onEvent(message)
      },
      onExit: (info) => {
        if (this.channel !== channel) return
        this.channel = null
        this.sessionId = null
        this.activeTurn = false
        this.releaseSandbox()
        this.options.onExit?.(info)
      }
    })
    channel.start()
    this.channel = channel
    return channel
  }

  start(input: EngineStartInput): Promise<EngineStartResult> {
    this.pending++
    const run = this.startChain.then(
      () => this.performStart(input),
      () => this.performStart(input)
    )
    this.startChain = run.then(() => undefined, () => undefined)
    return run.finally(() => { this.pending-- })
  }

  private async performStart(input: EngineStartInput): Promise<EngineStartResult> {
    this.resumableTurnId = undefined
    this.pendingWorkdir = input.projectRoot
    this.pendingMainCheckout = input.mainCheckout ?? null
    this.pendingSandbox = input.sandbox ?? null
    if (this.channel?.running) {
      // Even a rejected session.start has a process with the previous launch
      // profile. Always replace it before opening a different project.
      await this.command({ type: 'close' })
    }
    const channel = this.ensureChannel()
    if (!this.channel || !channel.running) {
      // spawn failed synchronously (missing binary, …)
      this.channel = null
      return { ok: false, code: 'transport', message: 'could not start the sidecar' }
    }
    const ready = await channel.hello()
    if (!ready.ok) {
      await channel.close()
      this.channel = null
      return { ok: false, code: ready.code, message: ready.message }
    }
    const started = await channel.request<SessionStartedReply>((id) => ({
      type: 'session.start',
      id,
      sessionId: input.sessionId,
      projectRoot: input.projectRoot,
      backend: input.backend,
      model: input.model,
      permission: input.permission,
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
      ...(input.rules !== undefined ? { rules: input.rules } : {}),
      ...(input.engine !== undefined ? { engine: input.engine } : {}),
      ...(input.history !== undefined ? { history: input.history } : {})
    }))
    if (!started.ok || started.reply.type !== 'session.started' || started.reply.sessionId !== input.sessionId) {
      await channel.close()
      if (this.channel === channel) {
        this.channel = null
        this.releaseSandbox()
      }
      if (!started.ok) return { ok: false, code: started.code, message: started.message }
      return { ok: false, code: 'protocol', message: 'The engine did not open the requested session.' }
    }
    this.sessionId = input.sessionId
    if (input.chatKey === input.sessionId && started.reply.sessionId === input.sessionId) {
      this.resumableTurnId = started.reply.resumableTurnId
    }
    return {
      ok: true,
      sessionId: started.reply.sessionId,
      ...(this.resumableTurnId ? { resumableTurnId: this.resumableTurnId } : {}),
      thinkingSupported: started.reply.thinkingSupported
    }
  }

  async command(command: EngineCommand): Promise<EngineCommandResult> {
    this.pending++
    try {
      return await this.performCommand(command)
    } finally {
      this.pending--
    }
  }

  private async performCommand(command: EngineCommand): Promise<EngineCommandResult> {
    const channel = this.channel
    if (command.type === 'close') {
      if (!channel?.running) {
        this.channel = null
        this.sessionId = null
        return { ok: true }
      }
      if (this.sessionId) {
        await channel.request((id) => ({ type: 'session.close', id, sessionId: this.sessionId as string }))
      }
      await channel.close()
      this.activeTurn = false
      this.channel = null
      this.sessionId = null
      this.releaseSandbox()
      return { ok: true }
    }
    if (!channel?.running || !this.sessionId) {
      return { ok: false, code: 'transport', message: 'No session is open' }
    }
    const sessionId = this.sessionId
    if (command.type === 'turn.resume' && command.turnId !== this.resumableTurnId) {
      return { ok: false, code: 'invalid_state', message: 'This chat has no matching recovery point.' }
    }
    // Consume before awaiting the reply, including a failed or ambiguous request.
    if (['turn.resume', 'user.message', 'model.set', 'mode.set', 'permissions.set', 'settings.update',
      'context.compact', 'checkpoint.restore'].includes(command.type)) this.resumableTurnId = undefined
    switch (command.type) {
      case 'turn.resume': {
        return this.requestTurn(channel, id => ({ type: 'turn.resume', id, sessionId, turnId: command.turnId }))
      }
      case 'user.message': {
        return this.requestTurn(channel, (id) => ({
          type: 'user.message',
          id,
          sessionId,
          text: command.text,
          ...(command.displayText !== undefined ? { displayText: command.displayText } : {}),
          ...(command.images !== undefined ? { images: command.images } : {}),
          ...(command.attachments !== undefined && command.attachments.length > 0
            ? { attachments: command.attachments }
            : {})
        }))
      }
      case 'user.steer': {
        const result = await channel.request((id) => ({
          type: 'user.steer',
          id,
          sessionId,
          text: command.text
        }))
        return ackResult(result)
      }
      case 'mode.set': {
        const permission = command.permission
        const effort = command.effort
        if (permission === undefined && effort === undefined) {
          return { ok: false, code: 'bad_request', message: 'mode.set needs permission or effort' }
        }
        const result = await channel.request((id) => ({
          type: 'mode.set',
          id,
          sessionId,
          ...(permission !== undefined ? { permission } : {}),
          ...(effort !== undefined ? { effort } : {})
        }))
        return ackResult(result)
      }
      case 'model.set': {
        const model = command.model
        const backend = command.backend
        if (model === undefined && backend === undefined) {
          return { ok: false, code: 'bad_request', message: 'model.set needs model or backend' }
        }
        const result = await channel.request((id) => ({
          type: 'model.set',
          id,
          sessionId,
          ...(model !== undefined ? { model } : {}),
          ...(backend !== undefined ? { backend } : {})
        }))
        return ackResult(result)
      }
      case 'approval.decision': {
        const result = await channel.request((id) => ({
          type: 'approval.decision',
          id,
          sessionId,
          requestId: command.requestId,
          decision: command.decision
        }))
        return ackResult(result)
      }
      case 'question.answer': {
        const result = await channel.request((id) => ({
          type: 'question.answer',
          id,
          sessionId,
          requestId: command.requestId,
          answer: command.answer
        }))
        return ackResult(result)
      }
      case 'patch.decision': {
        const result = await channel.request((id) => ({
          type: 'patch.decision',
          id,
          sessionId,
          requestId: command.requestId,
          decision: command.decision
        }))
        return ackResult(result)
      }
      case 'permissions.set': {
        const result = await channel.request((id) => ({
          type: 'permissions.set',
          id,
          sessionId,
          rules: command.rules
        }))
        return ackResult(result)
      }
      case 'capabilities.inspect': {
        const result = await channel.request<CapabilitiesReply>((id) => ({ type: 'capabilities.inspect', id, sessionId }))
        return capabilitiesResult('capabilities.inspect', result)
      }
      case 'settings.update': {
        const settings = command.settings
        const result = await channel.request<CapabilitiesReply>((id) => ({ type: 'settings.update', id, sessionId, settings }))
        return capabilitiesResult('settings.update', result)
      }
      case 'context.compact': {
        const result = await channel.request((id) => ({
          type: 'context.compact',
          id,
          sessionId,
          ...(command.focus !== undefined ? { focus: command.focus } : {})
        }))
        return ackResult(result)
      }
      case 'checkpoint.list': {
        const result = await channel.request<{ type: 'checkpoints'; replyTo: number; checkpoints: CheckpointInfo[] }>((id) => ({
          type: 'checkpoint.list',
          id,
          sessionId
        }))
        if (!result.ok) return { ok: false, code: result.code, message: result.message }
        if (result.reply.type !== 'checkpoints') return { ok: false, code: 'protocol', message: `checkpoint.list answered with ${result.reply.type}` }
        return { ok: true, checkpoints: result.reply.checkpoints }
      }
      case 'checkpoint.restore': {
        const result = await channel.request((id) => ({
          type: 'checkpoint.restore',
          id,
          sessionId,
          ...(command.rewind ? { rewind: true } : {}),
          ...(command.turnId ? { turnId: command.turnId } : {})
        }))
        return ackResult(result)
      }
      case 'jobs.list': {
        const result = await channel.request<{ type: 'jobs'; replyTo: number; jobs: Array<{ id: string; kind: string; status: string; command: string; outputPreview: string; exitCode?: number; startedAt: string; finishedAt?: string }> }>((id) => ({
          type: 'jobs.list',
          id,
          sessionId
        }))
        if (!result.ok) return { ok: false, code: result.code, message: result.message }
        if (result.reply.type !== 'jobs') return { ok: false, code: 'protocol', message: `jobs.list answered with ${result.reply.type}` }
        return { ok: true, jobs: result.reply.jobs }
      }
      case 'jobs.kill': {
        const result = await channel.request((id) => ({ type: 'jobs.kill', id, sessionId, taskId: command.taskId }))
        return ackResult(result)
      }
      case 'cancel': {
        const result = await channel.request((id) => ({ type: 'cancel', id, sessionId }))
        return ackResult(result)
      }
    }
  }

  private async requestTurn(channel: SidecarChannel, build: Parameters<SidecarChannel['request']>[0]): Promise<EngineCommandResult> {
    // Protect the interval between turn.accepted and turn.started. A short
    // turn can even finish in the same stdout read as its acceptance.
    if (this.activeTurn) return { ok: false, code: 'turn_active', message: 'A turn is already running.' }
    this.activeTurn = true
    const result = await channel.request<TurnAcceptedReply>(build)
    if (!result.ok) {
      if (this.channel === channel && result.code !== 'timeout' && result.code !== 'turn_active') this.activeTurn = false
      return { ok: false, code: result.code, message: result.message }
    }
    if (result.reply.type !== 'turn.accepted') return { ok: false, code: 'protocol', message: 'The turn was not accepted.' }
    return { ok: true, turnId: result.reply.turnId }
  }

  /**
   * `GET /v1/models`. Main owns the API key: it resolves one from the backend kind and hands
   * it here, so no key ever comes back up through the bridge or the renderer.
   */
  probe(baseURL: string, options?: { apiKey?: string; kind?: BackendKind }): Promise<ModelsProbe> {
    return probeModels(baseURL, options)
  }

  dispose(): void {
    this.activeTurn = false
    this.channel?.kill()
    this.channel = null
    this.sessionId = null
    this.releaseSandbox()
  }
}

function capabilitiesResult(
  type: string,
  result: { ok: true; reply: ServerMessage } | { ok: false; code: string; message: string }
): EngineCommandResult {
  if (!result.ok) return { ok: false, code: result.code, message: result.message }
  if (result.reply.type !== 'capabilities') {
    return { ok: false, code: 'protocol', message: `${type} answered with ${result.reply.type}` }
  }
  return { ok: true, report: (result.reply as CapabilitiesReply).report }
}

function ackResult(result: { ok: true; reply: ServerMessage } | { ok: false; code: string; message: string }): EngineCommandResult {
  if (!result.ok) return { ok: false, code: result.code, message: result.message }
  if (result.reply.type !== 'ack') return { ok: false, code: 'protocol', message: `expected ack, got ${result.reply.type}` }
  return { ok: true }
}
