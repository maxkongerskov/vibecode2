#!/usr/bin/env node
// Phase-10 gate driver (`npm run smoke:ux`). One Electron launch: the live scripted stream
// on `#/ux`, view-mode/theme snapshots and the reduced-motion emulation run in
// src/main/ux-smoke.ts and write docs/evidence/phase-10-*.png.
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const { code } = await new Promise((resolve) => {
  const child = spawn(electronPath, ['.'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, VIBECODE2_SMOKE: 'ux' }
  })
  child.on('exit', (exitCode, signal) => {
    if (signal) console.error(`VIBECODE2_SMOKE ux killed by ${signal}`)
    resolve({ code: exitCode ?? 1 })
  })
  child.on('error', (error) => {
    console.error('VIBECODE2_SMOKE ux spawn failed', error)
    resolve({ code: 1 })
  })
})
process.exit(code)
