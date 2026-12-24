import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import type { SessionSearch } from "@vibest/app-api/api"
import { useApp } from "@vibest/app-api/context"
import { relativeTime } from "@vibest/state/vibest-model"
import { Button, Inline, Input, Page, Stack, Text, Tile } from "@vibest/ui"
import { SearchIcon } from "lucide-react"
import { useState } from "react"

import { EmptyState, MachineChip } from "./common.tsx"
import { useAt, useGroups } from "./project-data.ts"

const SPEAKER = { user: "You", agent: "Agent", session: "Another session", vibest: "Vibest" } as const

function Found({
  hit,
  groups,
  query,
}: {
  hit: SessionSearch["data"][number]
  groups: ReturnType<typeof useGroups>
  query: string
}) {
  const at = useAt()(hit.projectId, hit.environmentId)

  const group = groups.find((g) =>
    g.members.some((m) => m.project.project.projectId === hit.projectId && m.environmentId === hit.environmentId),
  )

  return (
    <Tile
      render={
        <Link
          params={{ ...at.params, sessionId: hit.sessionId }}
          search={{ ...at.search, message: hit.messageId, text: query }}
          to="/p/$project/agents/$sessionId"
        />
      }
    >
      <Inline gap="sm" wrap>
        <Text weight="medium">{hit.title === "" ? hit.sessionId : hit.title}</Text>
        <Text size="xs" tone="muted">
          {group?.label ?? hit.projectDirectory ?? hit.projectId}
        </Text>
        {group === undefined ? null : <MachineChip environmentId={hit.environmentId} group={group} />}
        <Text size="xs" tone="muted">
          {SPEAKER[hit.saidBy]}, {relativeTime(hit.saidAt, Date.now())}
        </Text>
      </Inline>
      <Text size="xs" tone="muted" wrap>
        {hit.text}
      </Text>
    </Tile>
  )
}

function Answer({ answer, query }: { answer: SessionSearch; query: string }) {
  const groups = useGroups()

  return (
    <Stack gap="sm">
      {answer.unanswered.map((machine) => (
        <Text key={machine.environmentId} size="xs" tone="warning">
          Not searched: {machine.name}. {machine.message}
        </Text>
      ))}
      {answer.unread === 0 ? null : (
        <Text size="xs" tone="muted">
          Still reading {answer.unread === 1 ? "1 older conversation" : `${answer.unread} older conversations`}; search
          again later to find what is in them.
        </Text>
      )}
      {answer.data.length === 0 ? (
        <EmptyState
          description="It looks for the exact text, with English letters in any case."
          icon={SearchIcon}
          title="Nothing found"
        />
      ) : (
        answer.data.map((hit) => (
          <Found groups={groups} hit={hit} key={`${hit.environmentId}/${hit.sessionId}`} query={query} />
        ))
      )}
    </Stack>
  )
}

export function SearchView({ query }: { query: string }) {
  const { api } = useApp()
  const navigate = useNavigate()
  const [text, setText] = useState(query)

  const read = useQuery({
    queryKey: ["session-search", query],
    queryFn: () => api.search(query),
    enabled: query !== "",
    staleTime: 0,
  })

  return (
    <Page>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void (text === query ? read.refetch() : navigate({ to: "/search", search: { query: text } }))
        }}
        role="search"
      >
        <Inline gap="sm">
          <Input
            aria-label="Search conversations"
            autoFocus
            onChange={(event) => setText(event.target.value)}
            placeholder="A phrase, an error message or a branch name"
            type="search"
            value={text}
          />
          <Button disabled={text === ""} type="submit">
            Search
          </Button>
        </Inline>
      </form>
      {query === "" ? null : read.isError ? (
        <Text tone="destructive">Couldn't search the conversations.</Text>
      ) : read.data === undefined ? (
        <Text tone="muted">Searching…</Text>
      ) : (
        <Answer answer={read.data} query={query} />
      )}
    </Page>
  )
}
