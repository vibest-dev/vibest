import { useLive } from "@vibest/app-api/context"
import { useGroups, useOpenAttention } from "@vibest/app-api/project-data"
import { useMemo } from "react"

import { homeOf } from "./home.ts"

export const useHome = () => {
  const state = useLive((each) => each)
  const groups = useGroups()
  const { open, loading } = useOpenAttention()
  const home = useMemo(() => homeOf(state, groups, open), [state, groups, open])

  return { state, home, open, loading }
}
