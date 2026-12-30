import { describe, expect, it } from 'vitest'
import { titleMenuBindLabel } from '@modules/session'

describe('chat title menu', () => {
  it('changes the folder action wording when the chat is already bound', () => {
    expect(titleMenuBindLabel(false)).toBe('Bind folder…')
    expect(titleMenuBindLabel(true)).toBe('Bind to other folder?')
  })
})
