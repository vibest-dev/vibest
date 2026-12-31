import { Link } from "@tanstack/react-router"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import type { Automation } from "@vibest/schema/automation"
import { nextRun } from "@vibest/state/automations"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { projectMark } from "@vibest/state/project-mark"
import { Button, Inline, Page, ProjectTile, Stack, Text, Tile } from "@vibest/ui"

import { EmptyState } from "./common.tsx"

export const triggerText = (trigger: typeof Automation.Trigger.Encoded): string => {
  switch (trigger.type) {
    case "at":
      return `at ${trigger.at}`
    case "every":
      return `every ${trigger.every}`
    case "cron":
      return `cron ${trigger.cron}`
    case "event":
      return `on ${trigger.server} ${trigger.event}`
  }
}

const STATUS_TONE = { active: "info", paused: "warning", done: "muted" } as const

const runs = (count: number): string => (count === 1 ? "1 run" : `${count} runs`)

function AutomationTile({ item, project, now }: { item: VibestAutomation; project: ProjectGroup | null; now: number }) {
  const pause = usePause()
  const disconnected = useDisconnected(item.environmentId)

  const facts = [
    triggerText(item.trigger),
    runs(item.runCount),
    ...(item.lastOutcome === undefined ? [] : [`last ${item.lastOutcome}`]),
    ...(item.nextDueAt === undefined || item.status !== "active" || disconnected
      ? []
      : [`next run ${nextRun(item, now)}`]),
  ]

  return (
    <Tile>
      <Inline gap="sm" justify="between" wrap>
        <Inline gap="sm">
          {project === null ? null : <ProjectTile mark={projectMark(project.name)} size={18} />}
          <Text
            render={
              <Link
                params={{ automationId: item.automationId }}
                search={{ env: item.environmentId }}
                to="/automation/$automationId"
              />
            }
            tone={disconnected ? "muted" : "default"}
            truncate
            weight="medium"
          >
            {item.name}
          </Text>
          {project === null ? null : (
            <Text size="xs" tone="muted">
              {project.label}
            </Text>
          )}
        </Inline>
        <Inline gap="sm">
          <Text size="xs" tone={disconnected ? "muted" : STATUS_TONE[item.status]}>
            {disconnected ? "disconnected" : item.status}
          </Text>
          {item.status === "done" ? null : (
            <Button
              disabled={pause.isPending || disconnected}
              onClick={() =>
                pause.mutate({
                  automationId: item.automationId,
                  environmentId: item.environmentId,
                  paused: item.status === "active",
                })
              }
              size="xs"
              variant="outline"
            >
              {item.status === "active" ? "Pause" : "Resume"}
            </Button>
          )}
        </Inline>
      </Inline>
      <Text size="xs" tone="muted">
        {facts.join(" · ")}
      </Text>
    </Tile>
  )
}

export function AutomationView() {
  const { loading, automations } = useAutomations()
  const groups = useGroups()
  const now = Date.now()

  const projectOf = (item: VibestAutomation): ProjectGroup | null =>
    groups.find((g) =>
      g.members.some((m) => m.environmentId === item.environmentId && m.project.project.projectId === item.projectId),
    ) ?? null

  if (loading) return null

  if (automations.length === 0)
    return (
      <Page>
        <EmptyState
          description="Scheduled and event automations agents create show up here."
          icon="automation"
          title="No automations"
        />
      </Page>
    )

  return (
    <Page>
      <Stack gap="sm">
        {automations.map((item) => (
          <AutomationTile item={item} key={item.automationId} now={now} project={projectOf(item)} />
        ))}
      </Stack>
    </Page>
  )
}
