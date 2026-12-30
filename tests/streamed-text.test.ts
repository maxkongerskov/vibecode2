import { describe, expect, it } from 'vitest'
import { nextStreamedText } from '@modules/transcript'

describe('streamed text cadence', () => {
  it('advances a bounded fraction of the backlog and reports completion', () => {
    const first = nextStreamedText('', 'abcdefghij')
    expect(first.text.length).toBeGreaterThan(0)
    expect(first.text.length).toBeLessThan(10)
    expect(first.done).toBe(false)
    expect(nextStreamedText(first.text, 'abcdefghij').text.startsWith(first.text)).toBe(true)

    let text = ''
    let steps = 0
    while (text.length < 10 && steps < 100) {
      const next = nextStreamedText(text, 'abcdefghij')
      expect(next.text.startsWith(text)).toBe(true)
      text = next.text
      steps += 1
    }
    expect(text).toBe('abcdefghij')
    expect(steps).toBeLessThan(100)
    expect(nextStreamedText('abcdefghij', 'abcdefghij')).toEqual({ text: 'abcdefghij', done: true })
  })

  it('snaps when the target is replaced or shorter than displayed text', () => {
    expect(nextStreamedText('hello world', 'hello')).toEqual({ text: 'hello', done: true })
    expect(nextStreamedText('hello', 'goodbye')).toEqual({ text: 'goodbye', done: true })
    expect(nextStreamedText('', '', 0.5)).toEqual({ text: '', done: true })
  })

  it('clamps the easing factor into a sane range', () => {
    expect(nextStreamedText('', 'abcdefghij', 0).text).toBe('a')
    expect(nextStreamedText('', 'abcdefghij', 10).text.length).toBeLessThanOrEqual(9)
  })
})
