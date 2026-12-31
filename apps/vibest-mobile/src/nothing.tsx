import { useLive } from "@vibest/app-api/context"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import type { ReactNode } from "react"

import { isAway } from "./computer-state.ts"
import type { ActionIcon } from "./icon.tsx"
import { EmptyState, Loading } from "./ui.tsx"

type Standing = "away" | "connecting" | "connected"

const standingOf = (computers: readonly VibestEnvironment[]): Standing => {
  if (computers.every(isAway)) return "away"

  return computers.some(({ status }) => status === "connecting") ? "connecting" : "connected"
}

export function Nothing({
  computers,
  loading,
  missing,
  icon,
  what,
  children,
}: {
  computers?: readonly string[]
  loading: boolean
  missing: boolean
  icon: ActionIcon
  what: string
  children: ReactNode
}) {
  const standing = useLive(({ environments }) =>
    standingOf(environments.filter(({ environmentId }) => computers?.includes(environmentId) !== false)),
  )

  if (!missing) return loading ? <Loading /> : children

  if (standing !== "away" && (loading || standing === "connecting")) return <Loading />

  return <EmptyState icon={icon} text="The environment has to answer first." title={`${what} can't be shown now`} />
}
