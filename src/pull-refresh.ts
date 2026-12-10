export const PULL_REFRESH_THRESHOLD = 64
export const PULL_REFRESH_MAX = 92

export type PullIntent = 'pending' | 'pull' | 'scroll'
export function pullIntent(dx: number, dy: number): PullIntent {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return 'pending'
  return dy > 0 && dy >= Math.abs(dx) * 1.3 ? 'pull' : 'scroll'
}
export function pullDistance(dy: number) {
  return Math.min(PULL_REFRESH_MAX, Math.max(0, dy) * .58)
}
export function canStartPull(scrollTop: number, touches: number, editing: boolean) {
  return scrollTop <= 1 && touches === 1 && !editing
}

type Task = () => Promise<void>
export function createRefreshRegistry() {
  const tasks = new Set<Task>()
  return {
    register(task: Task) {
      tasks.add(task)
      return () => { tasks.delete(task) }
    },
    async run() {
      if (!tasks.size) throw new Error('Les données ne sont pas encore disponibles.')
      const outcomes = await Promise.allSettled([...tasks].map(task => Promise.resolve().then(task)))
      if (outcomes.some(item => item.status === 'rejected')) throw new Error('Actualisation incomplète. Réessayez.')
    },
  }
}
export type RefreshRegistry = ReturnType<typeof createRefreshRegistry>
