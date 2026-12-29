// Conversation export: a session's stored transcript as one Markdown file (title +
// project/model line, then every block the transcript rendered). Pure, so the IPC
// handler only has to pick a path and write the string.
import { redactSecrets } from '@modules/protocol'
import type { SessionRecord } from './types'

type LooseBlock = Record<string, unknown>

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`
}

function fence(text: string, lang = ''): string {
  return `\`\`\`${lang}\n${text.replace(/\n$/, '')}\n\`\`\``
}

/** File-system-safe default export name from a session title. */
export function exportFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'session'}.md`
}

export function renderConversationMarkdown(
  record: SessionRecord,
  blocks: unknown[],
  options: { exportedAt?: number; projectName?: string } = {}
): string {
  const exportedAt = options.exportedAt ?? Date.now()
  const lines: string[] = []
  lines.push(`# ${record.title}`, '')
  const meta = [
    options.projectName ?? record.projectRoot.split('/').filter(Boolean).pop() ?? 'project',
    record.modelId ?? 'model',
    new Date(exportedAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
  ]
  lines.push(`_${meta.join(' · ')}_`, '')
  if (record.worktree) lines.push(`_Worktree branch: \`${record.worktree.branch}\` from \`${record.worktree.base}\`_`, '')

  for (const raw of blocks) {
    if (typeof raw !== 'object' || raw === null) continue
    const block = raw as LooseBlock
    const kind = str(block.kind)
    switch (kind) {
      case 'user': {
        lines.push(`## You`, '', str(block.content), '')
        break
      }
      case 'assistant': {
        const content = str(block.content).trim()
        if (content) lines.push(content, '')
        break
      }
      case 'thinking': {
        const content = str(block.content).trim()
        if (!content) break
        const seconds = num(block.durationSeconds)
        const summary = seconds !== null ? `Thinking · ${seconds}s` : 'Thinking'
        lines.push(`<details><summary>${summary}</summary>`, '', content, '', '</details>', '')
        break
      }
      case 'tool': {
        const name = str(block.name) || 'tool'
        const state = str(block.state) || 'ok'
        const ms = num(block.durationMs)
        const head = `> Tool \`${name}\` · ${state}${ms !== null ? ` · ${duration(ms)}` : ''}`
        lines.push(head)
        const result = str(block.resultContent).trim()
        if (result) {
          lines.push('>', ...result.split('\n').map((line) => `> ${line}`))
        }
        lines.push('')
        break
      }
      case 'approval': {
        const decision = str(block.decision) || 'pending'
        const tool = str(block.toolName)
        const command = str(block.command)
        lines.push(`> Approval · \`${tool}\` → **${decision}**${command ? ` — \`${command}\`` : ''}`, '')
        break
      }
      case 'question': {
        const answer = str(block.answer)
        lines.push(`> Question · ${str(block.question)} → **${answer || 'unanswered'}**`, '')
        break
      }
      case 'footer': {
        const prompt = num(block.promptTokens) ?? 0
        const completion = num(block.completionTokens) ?? 0
        const ms = num(block.durationMs)
        const rate = num(block.tokPerSecond)
        const parts = [
          ms !== null ? duration(ms) : null,
          `${prompt}↑ ${completion}↓`,
          rate !== null ? `${rate.toFixed(1)} tok/s` : null,
          str(block.model) || null
        ].filter((part): part is string => part !== null)
        lines.push(`---`, `_${parts.join(' · ')}_`, '')
        break
      }
      case 'error': {
        lines.push(`> **Error** · ${str(block.description)}`, '')
        break
      }
      case 'compaction': {
        lines.push(`> Compaction · ${num(block.droppedMessages) ?? 0} messages summarised`, '')
        break
      }
      case 'diff': {
        const path = str(block.path)
        lines.push(`**Diff · ${path}**`, '', fence(str(block.text), 'diff'), '')
        break
      }
      case 'build-guard': {
        lines.push(`> Build guard · ${str(block.status)}${str(block.reason) ? ` — ${str(block.reason)}` : ''}`, '')
        break
      }
      default:
        break
    }
  }
  // Exports leave the app: scrub obvious credentials from every block (and the title) in
  // one pass rather than mutating the stored transcript.
  return `${redactSecrets(lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd())}\n`
}
