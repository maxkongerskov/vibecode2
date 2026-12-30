import type { UserAttachment } from './generated'

/** One durable follow-up typed while a turn is running. */
export interface QueuedMessage {
  id: string
  text: string
  createdAt: number
  displayText?: string
  images?: string[]
  /** Display cards for attachments that travelled with this queued draft. */
  attachments?: UserAttachment[]
}
