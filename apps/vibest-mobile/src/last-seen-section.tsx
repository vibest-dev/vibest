import { useLive } from "@vibest/app-api/context"
import { ago } from "@vibest/state/automations"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import type { ReactNode } from "react"

import { computerLook } from "./computer-state.ts"
import { useComputers } from "./computers.ts"
import { MARK_ROW_INSET, Section } from "./ui.tsx"

export function LastSeen({
  environment: { environmentId, name, status },
  now,
  children,
}: {
  environment: VibestEnvironment
  now: number
  children: readonly ReactNode[]
}) {
  const seen = useComputers().lastAnswer(environmentId)
  const alone = useLive(({ environments }) => environments.length === 1)
  const { text } = computerLook(status)

  if (children.length === 0) return null

  if (alone) return <Section inset={MARK_ROW_INSET}>{children}</Section>

  return (
    <Section
      footer={seen === null ? text : `${text}. Last seen ${ago(seen, now)}.`}
      inset={MARK_ROW_INSET}
      title={name}
    >
      {children}
    </Section>
  )
}
