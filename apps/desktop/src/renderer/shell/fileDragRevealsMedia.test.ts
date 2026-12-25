// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchFileDragReveal } from './fileDragRevealsMedia'

const drag = (type: string, types: string[], relatedTarget: EventTarget | null = document.body): Event => {
  const e = new Event(type, { bubbles: true })
  Object.defineProperty(e, 'dataTransfer', { value: { types } })
  Object.defineProperty(e, 'relatedTarget', { value: relatedTarget })
  return e
}

describe('watchFileDragReveal', () => {
  let stop: (() => void) | null = null
  afterEach(() => { stop?.(); stop = null; document.body.innerHTML = '' })

  it('reveals once per OS file drag, again after it ends', () => {
    const reveal = vi.fn()
    stop = watchFileDragReveal(reveal)
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).toHaveBeenCalledTimes(1)
    document.body.dispatchEvent(drag('drop', ['Files']))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).toHaveBeenCalledTimes(2)
    // Moving between the window's own elements does not end it.
    document.body.dispatchEvent(drag('dragleave', ['Files'], document.body))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).toHaveBeenCalledTimes(2)
    // Leaving the window ends the drag too.
    document.body.dispatchEvent(drag('dragleave', ['Files'], null))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).toHaveBeenCalledTimes(3)
  })

  it('takes a mouse move or a lost focus as the end of a drag that left unseen', () => {
    const reveal = vi.fn()
    stop = watchFileDragReveal(reveal)
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    window.dispatchEvent(new Event('mousemove'))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    window.dispatchEvent(new Event('blur'))
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).toHaveBeenCalledTimes(3)
  })

  it('ignores a drag between the app\'s own elements', () => {
    const reveal = vi.fn()
    stop = watchFileDragReveal(reveal)
    document.body.dispatchEvent(drag('dragenter', ['application/x-lmcut-media']))
    expect(reveal).not.toHaveBeenCalled()
  })

  it('leaves the panels alone while a dialog is open', () => {
    const reveal = vi.fn()
    stop = watchFileDragReveal(reveal)
    document.body.innerHTML = '<div role="dialog"></div>'
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).not.toHaveBeenCalled()
  })

  it('stops after unsubscribe', () => {
    const reveal = vi.fn()
    watchFileDragReveal(reveal)()
    document.body.dispatchEvent(drag('dragenter', ['Files']))
    expect(reveal).not.toHaveBeenCalled()
  })
})
