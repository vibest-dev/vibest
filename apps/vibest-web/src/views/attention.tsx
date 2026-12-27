import type { OpenAsk } from "@vibest/state/project-focus"
import { fullName } from "@vibest/state/project-groups"
import { Page, SectionLabel, Stack, Text } from "@vibest/ui"
import { InboxIcon } from "lucide-react"

import { AttentionCard, EmptyState } from "./common.tsx"
import { useOpenAttention } from "./project-data.ts"

const askerOf = ({ ask, group }: OpenAsk): string | null =>
  group.sessions.find((s) => s.session.sessionId === ask.sessionId && s.session.environmentId === ask.environmentId)
    ?.session.title ?? null

export function AttentionView() {
  const { loading, open } = useOpenAttention()

  if (loading) return null

  if (open.length === 0)
    return (
      <Page>
        <EmptyState
          description="Requests agents send you, in any project, show up here."
          icon={InboxIcon}
          title="Nothing needs you"
        />
      </Page>
    )

  const projects = [...new Map(open.map((item) => [item.group.key, item.group])).values()]

  return (
    <Page>
      {projects.map((group) => (
        <Stack gap="sm" key={group.key}>
          <SectionLabel tone="warning">{fullName(group)}</SectionLabel>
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
