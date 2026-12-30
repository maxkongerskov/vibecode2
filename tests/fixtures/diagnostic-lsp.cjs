#!/usr/bin/env node
/* eslint-disable */
const fs = require('node:fs')
let buffer = Buffer.alloc(0)
let original
let ignoreExit = false
function frame(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
}
function handle({ method, params, id }) {
  fs.appendFileSync('lsp.log', method + '\n')
  if (method === 'exit') {
    if (!ignoreExit) process.exit(0)
    fs.writeFileSync('slow-exit.pid', String(process.pid))
    return setTimeout(() => process.exit(0), 5000)
  }
  if (method === 'initialize' || method === 'shutdown') {
    const data = frame({ id, result: method === 'initialize' ? { capabilities: { textDocumentSync: 1 } } : null })
    process.stdout.write(data.subarray(0, 7))
    return setImmediate(() => process.stdout.write(data.subarray(7)))
  }
  if (!params.textDocument) return
  const { uri, version, text } = params.textDocument
  if (version === 1) original = text
  const source = version === 1 ? original : params.contentChanges[0].text
  if (version === 2 && source === 'crash') process.exit(1)
  if (version === 2 && source === 'ignore-exit') ignoreExit = true
  function publish(messages, v = version) {
    const diagnostics = messages.map((message, line) => ({
      range: { start: { line, character: 0 }, end: { line, character: 1 } }, message
    }))
    return frame({ method: 'textDocument/publishDiagnostics', params: { uri, version: v, diagnostics } })
  }
  const errors = source.split('\n').filter(line => line.startsWith('error'))
  const unversioned = frame({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [{
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'stale-unversioned'
  }] } })
  const data = Buffer.concat([publish(['transient']), unversioned, publish(errors), publish(['stale'], 0)])
  const cut = data.indexOf('🍎') + 2
  process.stdout.write(data.subarray(0, cut))
  setImmediate(() => process.stdout.write(data.subarray(cut)))
}
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  while (true) {
    const end = buffer.indexOf('\r\n\r\n')
    if (end < 0) return
    const length = Number(buffer.subarray(0, end).toString().split(':')[1])
    if (buffer.length < end + 4 + length) return
    const body = buffer.subarray(end + 4, end + 4 + length)
    buffer = buffer.subarray(end + 4 + length)
    handle(JSON.parse(body.toString()))
  }
})
