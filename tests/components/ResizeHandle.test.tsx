/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ResizeHandle } from '../../src/components/ui/ResizeHandle'

function setup(width = 400) {
  const onResize = vi.fn()
  const onResizeEnd = vi.fn()
  render(<ResizeHandle label="Resize the preview" width={width} min={300} max={600} onResize={onResize} onResizeEnd={onResizeEnd} />)
  return { handle: screen.getByRole('separator', { name: 'Resize the preview' }), onResize, onResizeEnd }
}
/** A pointer event as a mouse would send it; jsdom takes the coordinates from the init. */
const at = (clientX: number, button = 0) => ({ clientX, button, pointerId: 1 })

describe('<ResizeHandle>', () => {
  afterEach(() => { document.body.classList.remove('rh-dragging') })

  it('says where it stands, for a screen reader', () => {
    const { handle } = setup(412.6)
    expect(handle).toHaveAttribute('aria-valuenow', '413')
    expect(handle).toHaveAttribute('aria-valuemin', '300')
    expect(handle).toHaveAttribute('aria-valuemax', '600')
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('tabindex', '0')
  })

  it('widens the pane as the pointer drags left, and narrows it to the right', () => {
    const { handle, onResize, onResizeEnd } = setup()
    fireEvent.pointerDown(handle, at(1000))
    expect(document.body).toHaveClass('rh-dragging')
    fireEvent.pointerMove(handle, at(950))
    expect(onResize).toHaveBeenLastCalledWith(450)
    fireEvent.pointerMove(handle, at(1060))
    expect(onResize).toHaveBeenLastCalledWith(340)
    // Nothing is stored until the drag is over, and then the last width once.
    expect(onResizeEnd).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, at(1060))
    expect(onResizeEnd).toHaveBeenCalledTimes(1)
    expect(onResizeEnd).toHaveBeenCalledWith(340)
    expect(document.body).not.toHaveClass('rh-dragging')
  })

  it('stops at the limits however far the pointer goes', () => {
    const { handle, onResize } = setup()
    fireEvent.pointerDown(handle, at(1000))
    fireEvent.pointerMove(handle, at(0))
    expect(onResize).toHaveBeenLastCalledWith(600)
    fireEvent.pointerMove(handle, at(5000))
    expect(onResize).toHaveBeenLastCalledWith(300)
  })

  it('ignores a move with no drag under way, and a press of another button', () => {
    const { handle, onResize, onResizeEnd } = setup()
    fireEvent.pointerMove(handle, at(900))
    fireEvent.pointerDown(handle, at(1000, 2))
    fireEvent.pointerMove(handle, at(900))
    fireEvent.pointerUp(handle, at(900))
    expect(onResize).not.toHaveBeenCalled()
    expect(onResizeEnd).not.toHaveBeenCalled()
    expect(document.body).not.toHaveClass('rh-dragging')
  })

  it('ends the drag when the pointer is taken away, keeping the width it had reached', () => {
    const { handle, onResize, onResizeEnd } = setup()
    fireEvent.pointerDown(handle, at(1000))
    fireEvent.pointerMove(handle, at(980))
    fireEvent.pointerCancel(handle, at(980))
    expect(onResizeEnd).toHaveBeenCalledWith(420)
    // The capture is lost after the cancel as well: that is not a second end.
    fireEvent.lostPointerCapture(handle, at(980))
    expect(onResizeEnd).toHaveBeenCalledTimes(1)
    fireEvent.pointerMove(handle, at(900))
    expect(onResize).toHaveBeenCalledTimes(1)
  })

  it('resizes from the keyboard: arrows by a step, Shift by a bigger one, Home and End to the limits', () => {
    const { handle, onResize, onResizeEnd } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onResize).toHaveBeenLastCalledWith(416)
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onResize).toHaveBeenLastCalledWith(384)
    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true })
    expect(onResize).toHaveBeenLastCalledWith(464)
    fireEvent.keyDown(handle, { key: 'Home' })
    expect(onResize).toHaveBeenLastCalledWith(300)
    fireEvent.keyDown(handle, { key: 'End' })
    expect(onResize).toHaveBeenLastCalledWith(600)
    // Each key press is a finished resize, so each is stored.
    expect(onResizeEnd).toHaveBeenCalledTimes(5)
    fireEvent.keyDown(handle, { key: 'a' })
    expect(onResize).toHaveBeenCalledTimes(5)
  })
})
