import { createContext, useContext, useEffect } from 'react'
import type { RefreshRegistry } from './pull-refresh'

export const PageRefreshContext = createContext<RefreshRegistry | null>(null)

export function usePageRefresh(task: () => Promise<void>) {
  const registry = useContext(PageRefreshContext)
  useEffect(() => registry?.register(task), [registry,task])
}
