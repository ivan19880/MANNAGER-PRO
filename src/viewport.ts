// iOS can resize the visual viewport without resizing the document.
export function observeMobileKeyboard() {
  const viewport = window.visualViewport
  if (!viewport) return () => {}
  const orientation = window.matchMedia('(orientation: portrait)')
  let restingHeight = viewport.height
  let frame = 0

  function measure() {
    frame = 0
    const focused = document.activeElement
    const editing = focused instanceof HTMLElement && (focused.isContentEditable ||
      focused instanceof HTMLTextAreaElement ||
      (focused instanceof HTMLInputElement &&
        !['button', 'checkbox', 'color', 'file', 'hidden', 'radio', 'range', 'reset', 'submit'].includes(focused.type)))
    const zoomed = Math.abs(viewport!.scale - 1) > 0.05
    if (!editing && !zoomed) restingHeight = viewport!.height
    document.documentElement.toggleAttribute('data-ivn-keyboard',
      Boolean(editing) && !zoomed && Math.max(restingHeight, document.documentElement.clientHeight) - viewport!.height > 100,
    )
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(measure)
  }

  function reorient() {
    restingHeight = viewport!.height
    schedule()
  }

  const events = ['focusin', 'focusout'] as const
  for (const event of events) document.addEventListener(event, schedule)
  viewport.addEventListener('resize', schedule)
  orientation.addEventListener('change', reorient)
  schedule()
  return () => {
    window.cancelAnimationFrame(frame)
    for (const event of events) document.removeEventListener(event, schedule)
    viewport.removeEventListener('resize', schedule)
    orientation.removeEventListener('change', reorient)
    document.documentElement.removeAttribute('data-ivn-keyboard')
  }
}
