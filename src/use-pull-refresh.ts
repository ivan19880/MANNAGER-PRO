import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { canStartPull, pullDistance, pullIntent, PULL_REFRESH_THRESHOLD } from './pull-refresh'
import type { RefreshRegistry, PullIntent } from './pull-refresh'

type Phase = 'idle' | 'refreshing' | 'success' | 'error' | 'offline'
type Gesture = { id: number; x: number; y: number; intent: PullIntent; distance: number }

export function usePullRefresh(main: RefObject<HTMLElement | null>, registry: RefreshRegistry) {
  const [distance,setDistance] = useState(0)
  const [phase,setPhase] = useState<Phase>('idle')
  const running = useRef(false)
  const mounted = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; window.clearTimeout(timer.current) }
  }, [])

  const refresh = useCallback(async () => {
    if (running.current) return
    window.clearTimeout(timer.current)
    setDistance(0)
    if (!navigator.onLine) {
      setPhase('offline')
      timer.current = window.setTimeout(() => setPhase('idle'),4000)
      return
    }
    running.current = true
    setPhase('refreshing')
    try {
      await registry.run()
      if (mounted.current) setPhase('success')
    } catch {
      if (mounted.current) setPhase(navigator.onLine ? 'error' : 'offline')
    } finally {
      running.current = false
      if (mounted.current) timer.current = window.setTimeout(() => setPhase('idle'),4000)
    }
  }, [registry])

  useEffect(() => {
    const element = main.current
    if (!element) return
    let gesture: Gesture | null = null
    let suppressUntil = 0
    const reset = () => { gesture = null; setDistance(0) }
    const start = (event: TouchEvent) => {
      if (running.current || event.touches.length !== 1) { reset(); return }
      const target = event.target
      const editing = document.documentElement.hasAttribute('data-ivn-keyboard') ||
        (target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"], [data-no-pull-refresh]'))
      if (!canStartPull(element.scrollTop, event.touches.length, editing)) return
      const touch = event.touches[0]!
      gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, intent: 'pending', distance: 0 }
    }
    const move = (event: TouchEvent) => {
      if (!gesture) return
      if (event.touches.length !== 1) { reset(); return }
      const touch = Array.from(event.touches).find(item => item.identifier === gesture?.id)
      if (!touch) { reset(); return }
      const dy = touch.clientY - gesture.y
      if (gesture.intent === 'pending') gesture.intent = pullIntent(touch.clientX - gesture.x,dy)
      if (gesture.intent === 'scroll' || element.scrollTop > 1) { reset(); return }
      if (gesture.intent !== 'pull') return
      // Keep native scrolling for ordinary gestures. Take ownership only when
      // dragging down from the top of the actual scroll container.
      if (!event.cancelable) { reset(); return }
      event.preventDefault()
      gesture.distance = pullDistance(dy)
      setDistance(gesture.distance)
      suppressUntil = Date.now() + 500
    }
    const end = (event: TouchEvent) => {
      if (!gesture) return
      if (!Array.from(event.changedTouches).some(item => item.identifier === gesture?.id)) return
      const pulling = gesture.intent === 'pull'
      const ready = pulling && gesture.distance >= PULL_REFRESH_THRESHOLD
      if (pulling) {
        if (event.cancelable) event.preventDefault()
        suppressUntil = Date.now() + 500
      }
      reset()
      if (ready) void refresh()
    }
    const click = (event: MouseEvent) => {
      if (event.detail !== 0 && Date.now() < suppressUntil) { event.preventDefault(); event.stopPropagation() }
    }
    element.addEventListener('touchstart',start,{passive:true})
    element.addEventListener('touchmove',move,{passive:false})
    element.addEventListener('touchend',end,{passive:false})
    element.addEventListener('touchcancel',reset)
    element.addEventListener('click',click,true)
    return () => {
      element.removeEventListener('touchstart',start)
      element.removeEventListener('touchmove',move)
      element.removeEventListener('touchend',end)
      element.removeEventListener('touchcancel',reset)
      element.removeEventListener('click',click,true)
    }
  }, [main,refresh])
  return { distance, phase, refresh }
}
