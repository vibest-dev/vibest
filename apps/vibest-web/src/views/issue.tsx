import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { issueKey, issuesKey } from "@vibest/app-api/queries"
import { githubPull } from "@vibest/state/github-pull"
import { artifactRelPath, isHttpUrl } from "@vibest/state/panel-data"
import { ISSUE_ORDER, issueLabel, type VibestIssueStatus } from "@vibest/state/project-focus"
import {
  Inline,
  List,
  ListRow,
  Page,
  SectionLabel,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Stack,
  Text,
  thingForFile,
  type ThingId,
  ThingTile,
  toastManager,
} from "@vibest/ui"
import { useEffect } from "react"

import { NotFound } from "./common.tsx"
import { cardOf, issueOwner, ownerOf, rememberProject, useGroup, useProjectData } from "./project-data.ts"
import { AgentTile, IssueIcon } from "./project.tsx"

const STATUS_ITEMS = ISSUE_ORDER.map((value) => ({ value, label: issueLabel(value) }))

const linkOf = (artifact: string) => (isHttpUrl(artifact) ? artifact : null)

const artifactThing = (artifact: string): ThingId => {
  const rel = artifactRelPath(artifact)

  if (rel !== null) return thingForFile(rel)

  if (githubPull(artifact) !== null) return "pull-request-open"

  return isHttpUrl(artifact) ? "page" : thingForFile(artifact)
}

export function IssueView({
  projectId,
  issueId,
  environmentId,
}: {
  projectId: string
  issueId: string
  environmentId?: string
}) {
  const { api } = useApp()
  const queryClient = useQueryClient()
  const found = useGroup(projectId, environmentId)
  const note = useLive((s) => s.note)
  const local = useLive((s) => s.localEnvironmentId)
  const { cards, issues: placed } = useProjectData(found)
  const where = found?.member.environmentId ?? ""
  const updated = useLive((s) => s.issues.find((i) => i.environmentId === where && i.issueId === issueId))

  const detail = useQuery({
    queryKey: issueKey(where, issueId),
    queryFn: () => api.issue(issueId, projectId, where),
    enabled: found !== null,
    staleTime: 0,
    refetchOnMount: "always",
  })

  const status = useMutation({
    mutationFn: (next: VibestIssueStatus) =>
      api.setIssueStatus({ issueId, projectId, environmentId: where, status: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: issueKey(where, issueId) })
      void queryClient.invalidateQueries({ queryKey: issuesKey(where, projectId) })
    },
    onError: (error) => {
      toastManager.add({ title: "Couldn't change the status", description: String(error), type: "error" })
    },
  })

  useEffect(() => {
    if (found) rememberProject(projectId)
  }, [found, projectId])

  if (!found) return note === "" ? <NotFound /> : null

  if (detail.isPending) return <Text tone="muted">Loading…</Text>

  if (detail.isError) return <NotFound description="This issue doesn't exist on this machine." />

  const listed = detail.data.issue
  const issue = updated && updated.updatedAt > listed.updatedAt ? updated : listed

  const listedCards = [...cards.active, ...cards.finished].filter((card) =>
    card.issues.some((i) => i.issueId === issueId),
  )

  const stopped = detail.data.sessions
    .filter(
      (s) =>
        !listedCards.some(
          (c) => c.session.session.sessionId === s.sessionId && c.session.session.environmentId === s.environmentId,
        ),
    )
    .map((s) => cardOf(s, s.environmentId === local, [issue]))

  const linked = [...listedCards, ...stopped]
  const now = Date.now()

  return (
    <Page>
      <Stack gap="lg">
        <Stack gap="sm">
          <Inline gap="sm">
            <IssueIcon status={issue.status} />
            <Text nowrap tone="muted">
              I-{issue.number}
            </Text>
            <Text size="lg" weight="semibold">
              {issue.title}
            </Text>
          </Inline>
          <Select
            disabled={status.isPending}
            items={STATUS_ITEMS}
            onValueChange={(value) => {
              if (value !== null && value !== issue.status) status.mutate(value)
            }}
            value={issue.status}
          >
            <SelectTrigger aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {ISSUE_ORDER.map((each) => (
                <SelectItem key={each} value={each}>
                  {issueLabel(each)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Stack>
        <Stack gap="sm">
          <SectionLabel tone="info">Agents</SectionLabel>
          {linked.length === 0 ? <Text tone="muted">No agent works on this issue.</Text> : null}
          {linked.map((card) => (
            <AgentTile
              issuesOn={(each) => (each.issueId === issueId ? found.member : issueOwner(found.group, placed)(each))}
              card={card}
              key={card.session.session.sessionId}
              member={ownerOf(found.group, card.session.session)}
              now={now}
            />
          ))}
        </Stack>
        <Stack gap="sm">
          <SectionLabel tone="muted">Artifacts</SectionLabel>
          {issue.artifacts.length === 0 ? <Text tone="muted">No artifacts yet.</Text> : null}
          <List>
            {issue.artifacts.map((artifact) => {
              const href = linkOf(artifact)

              return (
                <ListRow
                  key={artifact}
                  {...(href !== null && { render: <a href={href} rel="noreferrer" target="_blank" /> })}
                >
                  <ThingTile id={artifactThing(artifact)} size={18} />
                  <Text mono truncate>
                    {artifact}
                  </Text>
                </ListRow>
              )
            })}
          </List>
        </Stack>
      </Stack>
    </Page>
  )
}
