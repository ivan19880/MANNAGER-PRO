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
    const root = document.documentElement
    const editingWithKeyboard = Boolean(editing) && !zoomed && Math.max(restingHeight, root.clientHeight) - viewport!.height > 100
    root.toggleAttribute('data-ivn-keyboard', editingWithKeyboard)
    const top = editingWithKeyboard ? Math.max(0, viewport!.offsetTop || 0) : 0
    const inset = editingWithKeyboard ? Math.max(0, root.clientHeight - viewport!.height - top) : 0
    root.style.setProperty('--ivn-keyboard-top', `${Math.round(top)}px`)
    root.style.setProperty('--ivn-keyboard-inset', `${Math.round(inset)}px`)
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
  viewport.addEventListener('scroll', schedule)
  orientation.addEventListener('change', reorient)
  schedule()
  return () => {
    window.cancelAnimationFrame(frame)
    for (const event of events) document.removeEventListener(event, schedule)
    viewport.removeEventListener('resize', schedule)
    viewport.removeEventListener('scroll', schedule)
    orientation.removeEventListener('change', reorient)
    document.documentElement.removeAttribute('data-ivn-keyboard')
    document.documentElement.style.removeProperty('--ivn-keyboard-inset')
    document.documentElement.style.removeProperty('--ivn-keyboard-top')
  }
}
