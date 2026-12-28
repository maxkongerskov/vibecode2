import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

// VibeCode2 — Electron main, preload and React renderer in one build.
// Module rule (PLAN.md): code outside a module reaches it only through its public
// index, imported as "@modules/<name>". Enforced by eslint.config.mjs.
const modules = { '@modules': resolve('src/modules') }

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: modules }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: modules }
  },
  renderer: {
    plugins: [react()],
    resolve: { alias: modules }
  }
})
