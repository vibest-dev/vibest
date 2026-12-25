import { useGroups } from "@vibest/app-api/project-data"

import { AgentRow } from "./agent-row.tsx"
import { useEnded } from "./ended.ts"
import type { AgentLine } from "./home.ts"
import { ICONS } from "./icon.tsx"
import { EmptyState, Loading, MARK_ROW_INSET, Section, useSome } from "./ui.tsx"
import { useHome } from "./use-home.ts"

const FEW = 20

export function AgentSearch({ query, now }: { query: string; now: number }) {
  const { home } = useHome()
  const ended = useEnded(useGroups())
  const away = new Set(home.away.map(({ environment }) => environment.environmentId))
  const wanted = query.toLowerCase()
  const isNamed = ({ session }: AgentLine) => session.session.title.toLowerCase().includes(wanted)
  const [found, moreFound] = useSome(home.all.filter(isNamed), FEW)
  const [earlier, moreEarlier] = useSome(ended.lines.filter(isNamed), FEW)

  if (found.length + earlier.length === 0) {
    return ended.loading ? <Loading /> : <EmptyState icon={ICONS.search} title={`No agent named “${query}”`} />
  }

  return (
    <>
      {found.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET}>
          {found.map((line) => (
            <AgentRow
              key={line.session.session.sessionId}
              line={line}
              now={now}
              old={away.has(line.session.session.environmentId)}
            />
          ))}
          {moreFound}
        </Section>
      )}
      {earlier.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Earlier">
          {earlier.map((line) => (
            <AgentRow key={line.session.session.sessionId} line={line} now={now} />
          ))}
          {moreEarlier}
        </Section>
      )}
      {ended.loading ? <Loading label="Looking for earlier agents" /> : null}
    </>
  )
}
