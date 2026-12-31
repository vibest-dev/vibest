import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Model } from "@vibest/app-api/api"
import { modelSetting, tooLarge, useModels } from "@vibest/app-api/chat"
import { useApp, useLive } from "@vibest/app-api/context"
import type { Attachment } from "@vibest/app-api/draft"
import { type ProjectPlace, useGroups } from "@vibest/app-api/project-data"
import { issueKey } from "@vibest/app-api/queries"
import { isPicture } from "@vibest/app-api/turns"
import type { AgentEntry } from "@vibest/schema/session"
import { harnessProblem, harnessView } from "@vibest/state/harness-list"
import type { VibestIssue } from "@vibest/state/project-focus"
import { chosenHarness, chosenRole, usable } from "@vibest/state/start"
import { environmentPlace, isDisconnected } from "@vibest/state/vibest-model"
import { Predicate } from "effect"
import { useRouter } from "expo-router"
import { useState } from "react"
import { ScrollView, StyleSheet, View } from "react-native"

import { AttachmentStrip, AttachSheet } from "../chat/attachments.tsx"
import { Choices, MANY_CHOICES, modelsFailed } from "../chat/settings-sheet.tsx"
import { HeaderActions } from "../header-actions"
import { Icon } from "../icon.tsx"
import { HarnessIcon, harnessName, ProjectMark, TILE_SM } from "../marks.tsx"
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
  RowMark,
  Screen,
  Section,
  StaleBanner,
  tap,
  Txt,
} from "../ui.tsx"
import { ADD_PROJECT } from "./projects.tsx"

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

const whyNot = (error: Error, host: string): string =>
  Predicate.isTagged(error, "NoRuntime") || Predicate.isTagged(error, "RuntimeUnreachable")
    ? `The terminal service isn't running on ${host}. Run \`vibest\` there, then try again.`
    : `Your task is still here. Try again, or look at ${host} in Settings.`

function Project({ name, title, onPress }: { name: string; title: string; onPress: (() => void) | null }) {
  const label = `Project: ${name}`

  const mark = (
    <View style={styles.projectSlot}>
      <ProjectMark name={name} size={TILE_SM} />
    </View>
  )

  if (onPress === null) {
    return (
      <View accessibilityLabel={label} accessible style={styles.program}>
        {mark}
        <Txt kind="label" numberOfLines={1}>
          {title}
        </Txt>
      </View>
    )
  }

  return (
    <Chip label={label} leading={mark} onPress={onPress} testID="project" trailing={<Icon name="unfold" size={16} />}>
      {title}
    </Chip>
  )
}

function Program({ id, onPress }: { id: string; onPress: (() => void) | null }) {
  const name = harnessName(id)
  const label = `Coding agent: ${name}`

  const tile = (
    <View style={styles.programSlot}>
      <HarnessIcon harness={id} size={TILE_SM} />
    </View>
  )

  if (onPress === null) {
    return (
      <View accessibilityLabel={label} accessible style={styles.program}>
        {tile}
        <Txt kind="label" numberOfLines={1}>
          {name}
        </Txt>
      </View>
    )
  }

  return (
    <Chip label={label} leading={tile} onPress={onPress} testID="program" trailing={<Icon name="unfold" size={16} />}>
      {name}
    </Chip>
  )
}

const titleOf = (file: Attachment): string => (isPicture(file) ? "Photo" : file.name)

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
  const [roleId, setRoleId] = useState<string | null>(null)
  const [chosen, setChosen] = useState<{ of: string; model: Model } | null>(null)
  const [task, setTask] = useState(issue === undefined ? "" : `Work on I-${issue.number}: ${issue.title}\n`)
  const [files, setFiles] = useState<readonly Attachment[]>([])
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)

  const known = groups.flatMap((group) => group.members.map((member) => ({ group, member })))
  const places = known.filter(({ member }) => !isDisconnected(state, member.environmentId))

  const usualOf = (some: readonly ProjectPlace[]) => some.find((each) => isAt(each, preferences.place)) ?? some[0]
  const reachable = usualOf(places)
  const place = known.find((each) => isAt(each, picked)) ?? reachable ?? usualOf(known)

  if (picked === null && reachable !== undefined) setPicked(placeOf(reachable))

  const environmentId = place?.member.environmentId ?? ""
  const online = !isDisconnected(state, environmentId)
  const { harnesses } = harnessView(state, state.harnesses, environmentId)
  const programs = harnesses.filter(({ availability }) => availability !== "missing")

  const roles = useQuery({
    queryKey: ["roles", environmentId],
    queryFn: () => api.roles(environmentId),
    enabled: place !== undefined && online,
  })

  const role: AgentEntry | null = chosenRole(roles.data ?? [], roleId)
  const harness = chosenHarness(programs, harnessId)

  const { models, missing } = useModels(
    { harness: harness?.id ?? "", provider: null, environmentId },
    harness !== null && online,
  )

  const program = `${environmentId}:${harness?.id}`
  const model = chosen?.of === program ? chosen.model : null
  const usual = models.find((each) => each.default)

  const ofRole =
    role === null || role.model === undefined || role.harness !== harness?.id
      ? null
      : { providerId: role.provider ?? null, id: role.model }

  const setting = modelSetting(
    model ?? ofRole ?? (usual === undefined ? null : { providerId: usual.provider ?? null, id: usual.modelId }),
    models,
  )

  const prompt = task.trim()
  const large = tooLarge(files)
  const linked = issue !== undefined && place !== undefined && isAt(place, given) && names(prompt, issue) ? issue : null

  const start = useMutation({
    mutationFn: api.launch,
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

  const head = <HeaderActions left={IOS ? { label: "Close", icon: "x", onPress: () => router.back() } : undefined} />

  if (place === undefined) {
    return (
      <>
        {head}
        <Screen>
          <StaleBanner />
          {state.note === "" ? <EmptyState icon="folder" text={ADD_PROJECT} title="No project to start in" /> : null}
        </Screen>
      </>
    )
  }

  const { projectId } = place.member.project.project
  const computer = environmentPlace(state, environmentId).label
  const host = state.environments.find((each) => each.environmentId === environmentId)?.name ?? "the environment"
  const ready = harness !== null && (prompt !== "" || files.length > 0) && large === null && online
  const canPickPlace = places.some((each) => each !== place)
  const canPickProgram = programs.some((each) => each.id !== harness?.id)
  const canPickRole = (roles.data ?? []).some((each) => each.agentId !== role?.agentId)
  const canPickModel = setting.options.some(({ current }) => !current)

  return (
    <>
      {head}
      <Screen
        footer={
          <View style={styles.footer}>
            {start.error === null ? null : (
              <Callout icon="warning" text={whyNot(start.error, host)} title="Couldn't start the agent" tone="error" />
            )}
            <View style={styles.bar}>
              <IconButton
                label="Add photos or files"
                name="image"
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
                      ...(role !== null && { agent: role.agentId }),
                      model,
                      ...(prompt === "" ? { title: titleOf(files[0]!) } : { prompt }),
                      ...(files.length > 0 && { files: files.map(({ name, content }) => ({ name, content })) }),
                    })
                  }
                  testID="start-agent"
                >
                  Start agent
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
            <Project
              name={place.group.label}
              onPress={canPickPlace ? () => setOpen("project") : null}
              title={computer === null ? place.group.label : `${place.group.label} · ${computer}`}
            />
            {harness === null ? null : (
              <Program id={harness.id} onPress={canPickProgram ? () => setOpen("program") : null} />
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
          {large === null ? null : <Callout icon="warning" title={large} tone="error" />}
          <Section
            footer={harness !== null && missing === "failed" ? modelsFailed(harnessName(harness.id)) : undefined}
          >
            <ListRow
              chevron={canPickRole}
              detail={role?.agentId ?? "None"}
              leading={<RowIcon name="id-card" />}
              onPress={canPickRole ? () => setOpen("role") : undefined}
              testID="role"
              title="Role"
            />
            <ListRow
              chevron={canPickModel}
              detail={setting.value ?? "Default"}
              leading={<RowIcon name="cpu" />}
              onPress={canPickModel ? () => setOpen("model") : undefined}
              testID="model"
              title="Model"
            />
          </Section>
        </View>
        <Sheet onClose={close} open={open === "program"} tall={programs.length > 5} title="Coding agent">
          <Section inset={ICON_ROW_INSET}>
            {programs.map((each) => (
              <ListRow
                checked={each.id === harness?.id}
                disabled={!usable(each)}
                key={each.id}
                leading={
                  <RowMark>
                    <HarnessIcon harness={each.id} size={TILE_SM} />
                  </RowMark>
                }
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
        <Sheet onClose={close} open={open === "project"} tall={places.length > 5} title="Project">
          <Section inset={MARK_ROW_INSET}>
            {places.map((each) => {
              const { environmentId: where, project } = each.member

              return (
                <ListRow
                  checked={each === place}
                  key={`${where}:${project.project.projectId}`}
                  leading={
                    <View style={styles.markSlot}>
                      <ProjectMark name={each.group.label} size={TILE_SM} />
                    </View>
                  }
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
        <Sheet onClose={close} open={open === "role"} tall="whole" title="Role">
          <Section inset={ICON_ROW_INSET}>
            {(roles.data ?? []).map((each) => (
              <ListRow
                checked={each.agentId === role?.agentId}
                key={each.agentId}
                leading={
                  each.harness === undefined ? (
                    <RowIcon name="id-card" />
                  ) : (
                    <RowMark>
                      <HarnessIcon harness={each.harness} size={TILE_SM} />
                    </RowMark>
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
          tall={setting.options.length > MANY_CHOICES ? "whole" : setting.options.length > 5}
          title="Model"
        >
          <Choices
            onChoose={(to) => {
              setChosen({ of: program, model: to })
              close()
            }}
            setting={setting}
            titled={false}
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
  program: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.sm },
  markSlot: { width: 36, alignItems: "center", justifyContent: "center" },
  projectSlot: { width: 20, alignItems: "center", justifyContent: "center" },
  programSlot: { width: 16, alignItems: "center", justifyContent: "center" },
  files: { paddingHorizontal: space.lg, paddingVertical: space.sm },
})
