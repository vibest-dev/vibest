import { Page, SectionLabel, Stack, Text } from "@vibest/ui"
import { InboxIcon } from "lucide-react"

import { AttentionCard, EmptyState } from "./common.tsx"
import { type OpenAsk, useOpenAttention } from "./project-data.ts"

const askerOf = ({ ask, group }: OpenAsk): string | null =>
  group.sessions.find((s) => s.session.sessionId === ask.sessionId && s.session.environmentId === ask.environmentId)
    ?.session.title ?? null

export function AttentionView() {
  const { loading, open } = useOpenAttention()

  if (loading) return null

  if (open.length === 0)
    return (
      <Page width="narrow">
        <EmptyState
          description="Requests agents send you, in any project, show up here."
          icon={InboxIcon}
          title="Nothing needs you"
        />
      </Page>
    )

  const projects = [...new Map(open.map((item) => [item.group.key, item.group])).values()]

  return (
    <Page width="narrow">
      {projects.map((group) => (
        <Stack gap="sm" key={group.key}>
          <SectionLabel tone="warning">{group.label}</SectionLabel>
          {open
            .filter((item) => item.group.key === group.key)
            .map((item) => (
              <AttentionCard ask={item.ask} asker={askerOf(item)} key={item.ask.attentionId} />
            ))}
        </Stack>
      ))}
      <Text size="xs" tone="muted">
        {open.length === 1 ? "1 open request" : `${open.length} open requests`}
      </Text>
    </Page>
  )
}
