// Minimal NDJSON client for the harness benchmark. Mirrors the test helper's wire shape
// without importing TS path aliases, so the benchmark can run directly under Node.
import { spawn } from 'node:child_process'
import { isolatedEnvironment } from './evidence.mjs'

export class BenchClient {
  constructor(binaryPath, env) {
    this.child = spawn(binaryPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...isolatedEnvironment(env.VIBECODE2_ENGINE_HOME), ...env }
    })
    this.transcript = []
    this.queue = []
    this.waiters = []
    this.stderr = ''
    this.buffer = ''
    this.failure = undefined
    this.exitPromise = new Promise((resolve) => {
      this.child.on('close', (code, signal) => {
        this.fail(new Error(`sidecar exited ${code} (${signal})\n${this.stderr}`))
        resolve(code)
      })
    })
    this.child.stdout.setEncoding('utf8')
    this.child.stderr.setEncoding('utf8')
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk
      let index = this.buffer.indexOf('\n')
      while (index !== -1) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (line) {
          try {
            this.onLine(JSON.parse(line))
          } catch (error) {
            this.fail(error instanceof Error ? error : new Error(String(error)))
          }
        }
        index = this.buffer.indexOf('\n')
      }
    })
    this.child.stderr.on('data', (chunk) => {
      this.stderr += chunk
    })
    this.child.on('error', (error) => this.fail(error))
    this.child.stdin.on('error', (error) => this.fail(error))
  }

  onLine(message) {
    this.transcript.push(message)
    const index = this.waiters.findIndex((waiter) => waiter.predicate(message))
    if (index === -1) {
      this.queue.push(message)
      return
    }
    const [waiter] = this.waiters.splice(index, 1)
    clearTimeout(waiter.timer)
    waiter.resolve(message)
  }

  fail(error) {
    if (this.failure) return
    this.failure = error
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
  }

  send(message) {
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  next(predicate, timeoutMs = 25_000) {
    const index = this.queue.findIndex(predicate)
    if (index !== -1) return Promise.resolve(this.queue.splice(index, 1)[0])
    if (this.failure) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((waiter) => waiter.timer === timer)
        if (idx !== -1) this.waiters.splice(idx, 1)
        reject(new Error(`timed out after ${timeoutMs}ms\nstderr:\n${this.stderr}`))
      }, timeoutMs)
      this.waiters.push({ predicate, resolve, reject, timer })
    })
  }

  async request(message, predicate, timeoutMs = 25_000) {
    this.send(message)
    return this.next(predicate, timeoutMs)
  }

  async close(timeoutMs = 5_000) {
    this.child.stdin.end()
    let timer
    const result = await Promise.race([
      this.exitPromise,
      new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs) })
    ])
    clearTimeout(timer)
    if (result === 'timeout') {
      this.child.kill('SIGKILL')
      return null
    }
    return result
  }

  kill() {
    this.child.kill('SIGKILL')
  }
}
