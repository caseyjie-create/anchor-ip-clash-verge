import { createContext, use } from 'react'

import type { ExitTruthContext } from './exit-truth'
import type { GuardReport } from './guard-report'

export const GuardContext = createContext<{
  report: GuardReport
  ctx: ExitTruthContext & {
    currentEntryByLine: ReadonlyMap<string, string | undefined>
  }
} | null>(null)

export function useGuard() {
  const guard = use(GuardContext)
  if (!guard) throw new Error('Missing guard provider')
  return guard
}
