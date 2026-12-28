import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { VibestAutomation } from "@vibest/app-api/api"
import { useApp, useLive } from "@vibest/app-api/context"
import { useAutomations, useDisconnected, useGroups, usePause } from "@vibest/app-api/project-data"
import { automationsKey } from "@vibest/app-api/queries"
import { projectFinder } from "@vibest/state/attention"
import {
  ago,
  automationNow,
  automationSections,
  creatorOf,
  fenced,
  hasFailed,
  type HubAutomation,
  runCounts,
  STATUS_TEXT,
  targetText,
  triggerLabel,
  triggerWithZone,
} from "@vibest/state/automations"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import { useState } from "react"
import { StyleSheet, View } from "react-native"

import { Markdown } from "../chat/markdown.tsx"
import { useDemoExit } from "../demo-mark.tsx"
import { HeaderActions } from "../header-actions"
import { ICONS } from "../icon.tsx"
import { useRowLink } from "../list-place.ts"
import { ProjectMark, StatusPill } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { automationHref } from "../routes.ts"
import { space, type ToneName } from "../theme.ts"
import { Button, EmptyState, ListRow, MARK_ROW_INSET, Screen, Section, StaleBanner, Title, Txt } from "../ui.tsx"

const FEW = 3

const SENDS_TO = "Sends to "

const receiverId = ({ target, actor }: HubAutomation): string | undefined => {
  if (target?.type === "send") return target.sessionId

  return target === undefined && actor.type === "session" ? actor.sessionId : undefined
}

const toneOf = (automation: HubAutomation, now: number): ToneName => {
  if (hasFailed(automation, now)) return "error"

  return automation.status === "active" ? "working" : "idle"
}

function AutomationRow({ item, group, now }: { item: HubAutomation; group: ProjectGroup | null; now: number }) {
  const link = useRowLink(automationHref(item.environmentId, item.automationId))
  const away = useDisconnected(item.environmentId)
  const project = group === null ? "" : fullName(group)

  return (
    <ListRow
      {...link}
      chevron
      label={item.name}
      leading={<ProjectMark name={group?.label ?? ""} />}
      subtitle={`${triggerLabel(item.trigger)}\n${away ? project : `${automationNow(item, now)} · ${project}`}`}
      testID={`automation-${item.name}`}
      title={item.name}
      trailing={!away && hasFailed(item, now) ? <StatusPill tone="error">Failed</StatusPill> : null}
    />
  )
}

export function AutomationList() {
  const { loading, missing, automations } = useAutomations()
  const unknown = useLive((state) => state.note !== "" && state.projects.length === 0)
  const projectOf = projectFinder(useGroups())
  const refresh = useRefresh("automations")
  const now = useNow()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  return (
    <Screen onRefresh={refresh}>
      <HeaderActions demo={useDemoExit()} />
      <StaleBanner />
      {automations.length === 0 ? (
        <Nothing icon={ICONS.automation} loading={loading} missing={missing || unknown} what="Automations">
          <EmptyState
            icon={ICONS.automation}
            text="Scheduled and event automations agents create show up here."
            title="No automations yet"
          />
        </Nothing>
      ) : null}
      {automationSections(automations, now).map(({ title, shown, items }) => {
        const some = open.has(title) ? items : items.slice(0, Math.max(shown, FEW))

        return (
          <Section inset={MARK_ROW_INSET} key={title} title={title}>
            {some.map((item) => (
              <AutomationRow
                item={item}
                key={`${item.environmentId}:${item.automationId}`}
                now={now}
                group={projectOf(item)}
              />
            ))}
            {some.length === items.length ? null : (
              <ListRow
                onPress={() => setOpen(new Set([...open, title]))}
                title={`Show ${items.length - some.length} more`}
              />
            )}
          </Section>
        )
      })}
    </Screen>
  )
}

function Actions({ item }: { item: VibestAutomation }) {
  const { api, notify } = useApp()
  const queryClient = useQueryClient()
  const pause = usePause()
  const { automationId, environmentId, status } = item
  const active = status === "active"

  const run = useMutation({
    mutationFn: () => api.runAutomation({ automationId, environmentId }),
    onSuccess: () => {
      notify.done("Automation started")
      void queryClient.invalidateQueries({ queryKey: automationsKey(environmentId) })
    },
    onError: (error) => notify.failed("Couldn't run the automation", error),
  })

  return (
    <View style={styles.actions}>
      <View style={styles.action}>
        <Button busy={run.isPending} icon={ICONS.play} onPress={() => run.mutate()} testID="run-now">
          Run now
        </Button>
      </View>
      <View style={styles.action}>
        <Button
          busy={pause.isPending}
          icon={active ? ICONS.pause : ICONS.play}
          kind="secondary"
          onPress={() => pause.mutate({ automationId, environmentId, paused: active })}
        >
          {active ? "Pause" : "Resume"}
        </Button>
      </View>
    </View>
  )
}

export function AutomationDetail({ automationId, environmentId }: { automationId: string; environmentId: string }) {
  const { loading, missing, automations } = useAutomations()
  const groups = useGroups()
  const away = useDisconnected(environmentId)
  const refresh = useRefresh("automations")
  const now = useNow()
  const item = automations.find((a) => a.automationId === automationId && a.environmentId === environmentId)

  if (item === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        <Nothing
          computers={[environmentId]}
          icon={ICONS.automation}
          loading={loading}
          missing={missing && away}
          what="This automation"
        >
          <EmptyState icon={ICONS.automation} text="It does not exist, or it was removed." title="No automation here" />
        </Nothing>
      </Screen>
    )
  }

  const group = projectFinder(groups)(item)
  const target = targetText(item, creatorOf(item, group), group)
  const receiver = target?.startsWith(SENDS_TO) ? target.slice(SENDS_TO.length) : null
  const receipt = receiver !== null && item.lastOutput === `Sent prompt to ${receiverId(item)}`
  const ran = item.status !== "active" && item.lastRunAt !== undefined && !hasFailed(item, now)

  return (
    <Screen onRefresh={refresh} reading>
      <StaleBanner environmentId={environmentId} />
      <Title>{item.name}</Title>
      {item.status === "done" || away ? null : <Actions item={item} />}
      <Section>
        <ListRow
          title="Status"
          trailing={<StatusPill tone={toneOf(item, now)}>{STATUS_TEXT.get(item.status) ?? item.status}</StatusPill>}
        />
        <ListRow subtitle={triggerWithZone(item)} title="Runs" />
        {away || ran ? null : <ListRow subtitle={automationNow(item, now)} title="Now" />}
        {item.lastRunAt === undefined ? null : (
          <ListRow subtitle={`${ago(item.lastRunAt, now)} · ${runCounts(item)}`} title="Last run" />
        )}
        {target === null ? null : (
          <ListRow subtitle={receiver ?? target} title={receiver === null ? "Sends" : SENDS_TO.trim()} />
        )}
        {group === null ? null : <ListRow subtitle={fullName(group)} title="Project" />}
      </Section>
      <Section title={item.action.type === "prompt" ? "Prompt" : "Code"}>
        <View style={styles.block}>
          <Markdown text={item.action.type === "prompt" ? item.action.prompt : fenced(item.action.code, "js")} />
        </View>
      </Section>
      {item.lastOutput === undefined || receipt ? null : (
        <Section title="Last output">
          <View style={styles.block}>
            <Txt>{item.lastOutput}</Txt>
          </View>
        </Section>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: space.lg, paddingVertical: space.md },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
})
