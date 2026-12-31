import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useApp } from "@vibest/app-api/context"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import type { Automation } from "@vibest/schema/automation"
import { nextRun } from "@vibest/state/automations"
import { projectMark } from "@vibest/state/project-mark"
import { relativeTime } from "@vibest/state/vibest-model"
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Inline,
  List,
  ListRow,
  MarkdownView,
  Page,
  ProjectTile,
  SectionLabel,
  Stack,
  Text,
  Tile,
  toastManager,
} from "@vibest/ui"

import { triggerText } from "./automation.tsx"
import { NotFound } from "./common.tsx"

const STATUS_TONE = { active: "info", paused: "warning", done: "muted" } as const

const targetText = (target: typeof Automation.Target.Encoded | undefined, title: (id: string) => string): string => {
  if (target === undefined) return "No target: the result is kept"

  return target.type === "send" ? `Sends to ${title(target.sessionId)}` : `Starts a ${target.agent} agent`
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ListRow>
      <Text nowrap size="xs" tone="muted">
        {label}
      </Text>
      <Text>{children}</Text>
    </ListRow>
  )
}

export function AutomationDetailView({
  automationId,
  environmentId,
}: {
  automationId: string
  environmentId?: string
}) {
  const { api } = useApp()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const groups = useGroups()
  const pause = usePause()
  const { loading, automations } = useAutomations()

  const item = automations.find(
    (a) => a.automationId === automationId && (environmentId === undefined || a.environmentId === environmentId),
  )

  const where = item?.environmentId ?? ""
  const disconnected = useDisconnected(where)

  const failed = (title: string) => (error: Error) => {
    toastManager.add({ title, description: error.message, type: "error" })
  }

  const runNow = useMutation({
    mutationFn: () => api.runAutomation({ automationId, environmentId: where }),
    onSuccess: () => {
      toastManager.add({ title: "Run started", type: "success" })
      void queryClient.invalidateQueries({ queryKey: automationsKey(where) })
    },
    onError: failed("Couldn't run the automation"),
  })

  const remove = useMutation({
    mutationFn: () => api.removeAutomation({ automationId, environmentId: where }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: automationsKey(where) })
      void navigate({ to: "/automation" })
    },
    onError: failed("Couldn't remove the automation"),
  })

  if (loading) return null

  if (!item) return <NotFound description="This automation doesn't exist, or it was removed." />

  const now = Date.now()

  const titleOf = (sessionId: string) =>
    groups
      .flatMap((g) => g.sessions)
      .find((s) => s.session.sessionId === sessionId && s.session.environmentId === item.environmentId)?.session
      .title ?? sessionId

  const project = groups.find((g) =>
    g.members.some((m) => m.environmentId === item.environmentId && m.project.project.projectId === item.projectId),
  )

  return (
    <Page>
      <Stack gap="md">
        <Inline gap="sm" wrap>
          <Text size="lg" tone={disconnected ? "muted" : "default"} weight="semibold">
            {item.name}
          </Text>
          <Text size="xs" tone={disconnected ? "muted" : STATUS_TONE[item.status]}>
            {disconnected ? "disconnected" : item.status}
          </Text>
          {project === undefined ? null : (
            <Inline gap="xs">
              <ProjectTile mark={projectMark(project.name)} size={14} />
              <Text size="xs" tone="muted">
                {project.label}
              </Text>
            </Inline>
          )}
        </Inline>
        <Inline gap="sm" wrap>
          {item.status === "done" ? null : (
            <Button
              disabled={pause.isPending || disconnected}
              onClick={() => pause.mutate({ automationId, environmentId: where, paused: item.status === "active" })}
              size="sm"
              variant="outline"
            >
              {item.status === "active" ? "Pause" : "Resume"}
            </Button>
          )}
          {item.status === "done" ? null : (
            <Button
              disabled={runNow.isPending || disconnected}
              onClick={() => runNow.mutate()}
              size="sm"
              variant="outline"
            >
              Run now
            </Button>
          )}
          <AlertDialog>
            <AlertDialogTrigger disabled={disconnected} render={<Button size="sm" variant="outline" />}>
              Remove
            </AlertDialogTrigger>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {item.name}?</AlertDialogTitle>
                <AlertDialogDescription>It stops running and leaves the list.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button size="sm" variant="ghost" />}>Cancel</AlertDialogClose>
                <Button disabled={remove.isPending} onClick={() => remove.mutate()} size="sm" variant="destructive">
                  Remove
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </Inline>
      </Stack>
      <List>
        <Fact label="Trigger">{triggerText(item.trigger)}</Fact>
        <Fact label="Target">{item.invalidTarget ?? targetText(item.target, titleOf)}</Fact>
        <Fact label="Runs">
          {item.runCount}
          {item.failures > 0 ? `, ${item.failures} failed` : ""}
        </Fact>
        {item.lastRunAt === undefined ? null : (
          <Fact label="Last run">
            {relativeTime(item.lastRunAt, now)} ago{item.lastOutcome === undefined ? "" : `, ${item.lastOutcome}`}
          </Fact>
        )}
        {item.nextDueAt === undefined || item.status !== "active" || disconnected ? null : (
          <Fact label="Next run">{nextRun(item, now)}</Fact>
        )}
      </List>
      <Stack gap="sm">
        <SectionLabel tone="info">{item.action.type === "prompt" ? "Prompt" : "Code"}</SectionLabel>
        <Tile>
          {item.action.type === "prompt" ? (
            <MarkdownView source={item.action.prompt} />
          ) : (
            <Text mono size="xs" wrap>
              {item.action.code}
            </Text>
          )}
        </Tile>
      </Stack>
      {item.lastOutput === undefined ? null : (
        <Stack gap="sm">
          <SectionLabel tone="muted">Last output</SectionLabel>
          <Tile>
            <Text mono size="xs" wrap>
              {item.lastOutput}
            </Text>
          </Tile>
        </Stack>
      )}
      {item.state === undefined ? null : (
        <Stack gap="sm">
          <SectionLabel tone="muted">State</SectionLabel>
          <Tile>
            <Text mono size="xs" wrap>
              {JSON.stringify(item.state, null, 2)}
            </Text>
          </Tile>
        </Stack>
      )}
    </Page>
  )
}
