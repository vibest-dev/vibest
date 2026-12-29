import { useLive } from "@vibest/app-api/context"
import { agentsByStarter, agentsUnder, type ProjectGroup } from "@vibest/state/project-groups"
import { inboxRank } from "@vibest/state/project-status"
import { environmentPlace, sessionKey, type VibestSession, type VibestState } from "@vibest/state/vibest-model"
import { type ReactNode, useMemo } from "react"

import { AgentRow } from "./agent-row.tsx"
import { askKey, inboxOfAgent } from "./home.ts"
import { useNow } from "./now.ts"
import { MARK_ROW_INSET, Section, useSome } from "./ui.tsx"
import { useHome, useLineText } from "./use-home.ts"

const rankOf = (session: VibestSession, asking: ReadonlySet<string>): number =>
  asking.has(sessionKey(session.session)) ? inboxRank("needs-you") : inboxRank(inboxOfAgent(session))

const treeOf = ({ sessions, tops }: ProjectGroup, asking: ReadonlySet<string>) => {
  const byUrgency = (a: VibestSession, b: VibestSession): number =>
    rankOf(a, asking) - rankOf(b, asking) || (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0)

  const started = agentsByStarter([...sessions].sort(byUrgency))

  return [...tops]
    .sort(byUrgency)
    .flatMap((session) => [{ session, depth: 0 }, ...agentsUnder(started, session.session, 1)])
}

export const whereOf = (state: VibestState, { session }: VibestSession): string | null =>
  environmentPlace(state, session.environmentId).label

export function ProjectAgents({ group, few, children }: { group: ProjectGroup; few: number; children?: ReactNode }) {
  const state = useLive((each) => each)
  const { open } = useHome()
  const textOf = useLineText()
  const now = useNow()
  const asking = useMemo(() => new Set(open.map(({ ask }) => askKey(ask))), [open])
  const rows = useMemo(() => treeOf(group, asking), [asking, group])
  const [some, more] = useSome(rows, few)

  return (
    <Section inset={MARK_ROW_INSET}>
      {children}
      {some.map(({ session, depth }) => {
        const line = {
          session,
          text: textOf(session),
          place: whereOf(state, session) ?? group.label,
          helpers: 0,
          asking: asking.has(sessionKey(session.session)),
        }

        return (
          <AgentRow
            depth={depth}
            key={sessionKey(session.session)}
            line={line}
            now={now}
            place={group.members.length > 1}
          />
        )
      })}
      {more}
    </Section>
  )
}
