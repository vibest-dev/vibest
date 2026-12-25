import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { LaunchRequest } from "@vibest/app-api/api"
import { modelSetting, tooLarge } from "@vibest/app-api/chat"
import { useApp, useLive } from "@vibest/app-api/context"
import type { Attachment } from "@vibest/app-api/draft"
import { type ProjectPlace, useGroups } from "@vibest/app-api/project-data"
import { issueKey } from "@vibest/app-api/queries"
import type { Chat } from "@vibest/schema/chat"
import type { AgentEntry } from "@vibest/schema/session"
import { harnessProblem, harnessView } from "@vibest/state/harness-list"
import type { VibestIssue } from "@vibest/state/project-focus"
import { chosenHarness, usable } from "@vibest/state/start"
import { environmentPlace, isDisconnected } from "@vibest/state/vibest-model"
import { Predicate } from "effect"
import { useRouter } from "expo-router"
import { useState } from "react"
import { ScrollView, StyleSheet, View } from "react-native"

import { AttachmentStrip, AttachSheet } from "../chat/attachments.tsx"
import { Choices } from "../chat/settings-sheet.tsx"
import { isConnecting } from "../computer-state.ts"
import { HeaderActions } from "../header-actions"
import { Icon, ICONS } from "../icon.tsx"
import { HarnessGlyph, HarnessIcon, harnessName, ProjectMark } from "../marks.tsx"
import { IOS } from "../platform.ts"
import { changePreferences, usePreferences } from "../preferences.ts"
import { agentHref } from "../routes.ts"
import { Sheet } from "../sheet.tsx"
import { space } from "../theme.ts"
import { useToast } from "../toast.tsx"
import {
  Button,
  Callout,
  Chip,
  EmptyState,
  Field,
  IconButton,
  ICON_ROW_INSET,
  ListRow,
  Loading,
  MARK_ROW_INSET,
  RowIcon,
  Screen,
  Section,
  StaleBanner,
  tap,
} from "../ui.tsx"
import { ADD_PROJECT } from "./projects.tsx"

const GENERAL = "general"

interface Place {
  readonly environmentId: string
  readonly projectId: string
}

const isAt = ({ member }: ProjectPlace, place: Place | null | undefined): boolean =>
  member.environmentId === place?.environmentId && member.project.project.projectId === place.projectId

const placeOf = ({ member }: ProjectPlace): Place => ({
  environmentId: member.environmentId,
  projectId: member.project.project.projectId,
})

type Open = "project" | "program" | "role" | "model" | "files" | null

const NOT_SENT = "The agent started, but your task did not reach it"

const whyNot = (error: Error, host: string): string =>
  Predicate.isTagged(error, "NoRuntime") || Predicate.isTagged(error, "RuntimeUnreachable")
    ? `The terminal service isn't running on ${host}. Run \`vibest\` there, then try again.`
    : `Your task is still here. Try again, or look at ${host} in Settings.`

const names = (task: string, { number }: VibestIssue): boolean => new RegExp(`\\bI-${number}\\b`).test(task)

export function NewAgentOnIssue({ given, issueId }: { given: Place; issueId: string }) {
  const { api } = useApp()

  const { data, isPending } = useQuery({
    queryKey: issueKey(given.environmentId, issueId),
    queryFn: () => api.issue(issueId, given.projectId, given.environmentId),
  })

  if (isPending) {
    return (
      <Screen>
        <Loading />
      </Screen>
    )
  }

  return <NewAgentScreen given={given} issue={data?.issue} />
}

export function NewAgentScreen({ given, issue }: { given: Place | null; issue?: VibestIssue | undefined }) {
  const { api, notify } = useApp()
  const router = useRouter()
  const queryClient = useQueryClient()
  const toast = useToast()
  const state = useLive((each) => each)
  const groups = useGroups()
  const preferences = usePreferences()
  const [picked, setPicked] = useState<Place | null>(given)
  const [harnessId, setHarnessId] = useState(preferences.harness)
  const [roleId, setRoleId] = useState(GENERAL)
  const [chosen, setChosen] = useState<{ of: string; model: Chat.Info["model"] } | null>(null)
  const [task, setTask] = useState(issue === undefined ? "" : `Work on I-${issue.number}: ${issue.title}\n`)
  const [files, setFiles] = useState<readonly Attachment[]>([])
  const [open, setOpen] = useState<Open>(null)
  const [launched, setLaunched] = useState<string | null>(null)
  const close = () => setOpen(null)

  const known = groups.flatMap((group) => group.members.map((member) => ({ group, member })))
  const places = known.filter(({ member }) => !isDisconnected(state, member.environmentId))

  const usualOf = (some: readonly ProjectPlace[]) => some.find((each) => isAt(each, preferences.place)) ?? some[0]
  const reachable = usualOf(places)
  const place = known.find((each) => isAt(each, picked)) ?? reachable ?? usualOf(known)

  if (picked === null && reachable !== undefined) setPicked(placeOf(reachable))

  const environmentId = place?.member.environmentId ?? ""
  const online = !isDisconnected(state, environmentId)
  const view = harnessView(state, state.harnesses, environmentId)

  const roles = useQuery({
    queryKey: ["roles", environmentId],
    queryFn: () => api.roles(environmentId),
    enabled: place !== undefined && online,
  })

  const role: AgentEntry | undefined = roles.data?.find(({ agentId }) => agentId === roleId)
  const harness = chosenHarness(view.harnesses, harnessId)

  const models = useQuery({
    queryKey: ["models", environmentId, harness?.id, null],
    queryFn: () => api.models({ harness: harness?.id ?? "", provider: null, environmentId }),
    enabled: harness !== null && online,
  })

  const program = `${environmentId}:${harness?.id}`
  const model = chosen?.of === program ? chosen.model : null
  const usual = models.data?.find((each) => each.default)

  const ofRole =
    role?.model === undefined || role.harness !== harness?.id
      ? null
      : { provider: role.provider ?? null, model: role.model }

  const setting = modelSetting(
    model ?? ofRole ?? (usual === undefined ? null : { provider: usual.provider ?? null, model: usual.modelId }),
    models.data ?? [],
  )

  const prompt = task.trim()
  const large = tooLarge(files)
  const linked = issue !== undefined && place !== undefined && isAt(place, given) && names(prompt, issue) ? issue : null

  const start = useMutation({
    mutationFn: async (request: LaunchRequest) => {
      if (launched === null && files.length === 0) return api.launch({ ...request, prompt })

      const sessionId = launched ?? (await api.launch(request))

      setLaunched(sessionId)
      await api.sendToSession({
        sessionId,
        environmentId: request.environmentId,
        text: prompt,
        files: files.map(({ name, content }) => ({ name, content })),
        delivery: "queue",
      })

      return sessionId
    },
    onSuccess: (sessionId, { environmentId: where, projectId, harness: used }) => {
      changePreferences({ harness: used, place: { environmentId: where, projectId } })

      if (linked !== null)
        api
          .linkSession({ issueId: linked.issueId, projectId, environmentId: where, sessionId })
          .then(() => queryClient.invalidateQueries({ queryKey: issueKey(where, linked.issueId) }))
          .catch((error) => notify.failed(`Couldn't link the agent to I-${linked.number}`, error))

      router.back()
      router.push(agentHref(where, projectId, sessionId))
    },
  })

  const head = (
    <HeaderActions left={IOS ? { label: "Close", icon: ICONS.close, onPress: () => router.back() } : undefined} />
  )

  if (place === undefined) {
    return (
      <>
        {head}
        <Screen>
          <StaleBanner />
          {state.note === "" ? (
            <EmptyState icon={ICONS.projects} text={ADD_PROJECT} title="No project to start in" />
          ) : null}
          {state.note !== "" && isConnecting(state) ? <Loading label="Connecting" /> : null}
        </Screen>
      </>
    )
  }

  const { projectId } = place.member.project.project
  const computer = environmentPlace(state, environmentId).label
  const host = state.environments.find((each) => each.environmentId === environmentId)?.name ?? "the computer"
  const ready = harness !== null && (prompt !== "" || files.length > 0) && large === null && online

  return (
    <>
      {head}
      <Screen
        footer={
          <View style={styles.footer}>
            {start.error === null ? null : (
              <Callout
                icon={ICONS.error}
                text={launched === null ? whyNot(start.error, host) : "It is still here. Send it again."}
                title={launched === null ? "Couldn't start the agent" : NOT_SENT}
                tone="error"
              />
            )}
            <View style={styles.bar}>
              <IconButton
                label="Add photos or files"
                name={ICONS.photo}
                onPress={() => setOpen("files")}
                testID="add-files"
              />
              <View style={styles.start}>
                <Button
                  busy={start.isPending}
                  disabled={!ready}
                  onPress={() =>
                    harness !== null &&
                    start.mutate({
                      projectId,
                      environmentId,
                      harness: harness.id,
                      ...(role && { agent: role.agentId }),
                      model,
                    })
                  }
                  testID="start-agent"
                >
                  {launched === null ? "Start agent" : "Send the task"}
                </Button>
              </View>
            </View>
          </View>
        }
        form
      >
        <StaleBanner environmentId={environmentId} />
        <View style={styles.form}>
          <ScrollView
            contentContainerStyle={styles.chips}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
          >
            <Chip
              disabled={launched !== null || places.length === 0}
              label={`Project: ${place.group.label}`}
              leading={<ProjectMark name={place.group.label} size={20} />}
              onPress={() => setOpen("project")}
              testID="project"
              trailing={<Icon name={ICONS.dropdown} size={16} />}
            >
              {computer === null ? place.group.label : `${place.group.label} · ${computer}`}
            </Chip>
            {harness === null ? null : (
              <Chip
                disabled={launched !== null}
                label={`Coding agent: ${harnessName(harness.id)}`}
                leading={<HarnessGlyph harness={harness.id} size={16} />}
                onPress={() => setOpen("program")}
                testID="program"
                trailing={<Icon name={ICONS.dropdown} size={16} />}
              >
                {harnessName(harness.id)}
              </Chip>
            )}
          </ScrollView>
          <Section footer={linked === null ? undefined : `I-${linked.number} will show this agent.`}>
            <Field
              autoFocus={online}
              label="Task"
              multiline
              onChange={setTask}
              placeholder="What should the agent do?"
              prose
              testID="task"
              value={task}
            />
            {files.length === 0 ? null : (
              <View style={styles.files}>
                <AttachmentStrip files={files} onRemove={(at) => setFiles(files.filter((_, i) => i !== at))} />
              </View>
            )}
          </Section>
          {large === null ? null : <Callout icon={ICONS.error} title={large} tone="error" />}
          <Section>
            <ListRow
              chevron
              detail={role?.agentId ?? "None"}
              disabled={launched !== null || roles.data === undefined || roles.data.length === 0}
              leading={<RowIcon name={ICONS.role} />}
              onPress={() => setOpen("role")}
              testID="role"
              title="Role"
            />
            <ListRow
              chevron
              detail={setting.value ?? "Default"}
              disabled={launched !== null || setting.options.length === 0}
              leading={<RowIcon name={ICONS.model} />}
              onPress={() => setOpen("model")}
              testID="model"
              title="Model"
            />
          </Section>
        </View>
        <Sheet onClose={close} open={open === "program"} title="Coding agent">
          <Section inset={ICON_ROW_INSET}>
            {view.harnesses.map((each) => (
              <ListRow
                checked={each.id === harness?.id}
                disabled={!usable(each)}
                key={each.id}
                leading={<HarnessIcon harness={each.id} size={28} />}
                onPress={() => {
                  tap()
                  setHarnessId(each.id)
                  close()
                }}
                subtitle={harnessProblem(each.availability)}
                title={harnessName(each.id)}
              />
            ))}
          </Section>
        </Sheet>
        <Sheet onClose={close} open={open === "project"} tall title="Project">
          <Section inset={MARK_ROW_INSET}>
            {places.map((each) => {
              const { environmentId: where, project } = each.member

              return (
                <ListRow
                  checked={each === place}
                  key={`${where}:${project.project.projectId}`}
                  leading={<ProjectMark name={each.group.label} />}
                  onPress={() => {
                    tap()
                    setPicked(placeOf(each))
                    close()
                  }}
                  subtitle={each.member.label ?? project.project.directory}
                  title={each.group.label}
                />
              )
            })}
          </Section>
        </Sheet>
        <Sheet onClose={close} open={open === "role"} tall title="Role">
          <Section inset={ICON_ROW_INSET}>
            {(roles.data ?? []).map((each) => (
              <ListRow
                checked={each.agentId === role?.agentId}
                key={each.agentId}
                leading={
                  each.harness === undefined ? (
                    <RowIcon name={ICONS.role} />
                  ) : (
                    <HarnessIcon harness={each.harness} size={28} />
                  )
                }
                lines={3}
                onPress={() => {
                  tap()
                  setRoleId(each.agentId)

                  if (each.harness !== undefined) setHarnessId(each.harness)
                  close()
                }}
                subtitle={each.description}
                title={each.agentId}
              />
            ))}
          </Section>
        </Sheet>
        <Sheet
          onClose={close}
          open={open === "model"}
          tall="whole"
          title={harness === null ? "" : harnessName(harness.id)}
        >
          <Choices
            onChoose={(control) => {
              if (control.type === "model") setChosen({ of: program, model: control })
              close()
            }}
            setting={setting}
          />
        </Sheet>
        <AttachSheet
          onChosen={(chosen) => setFiles([...files, ...chosen])}
          onClose={close}
          onFailed={(why) => toast({ text: why, failed: true })}
          open={open === "files"}
        />
      </Screen>
    </>
  )
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm },
  start: { flex: 1 },
  form: { gap: space.md },
  bleed: { marginHorizontal: -space.lg, flexGrow: 0 },
  chips: { gap: space.sm, paddingHorizontal: space.lg },
  files: { paddingHorizontal: space.lg, paddingVertical: space.sm },
})
