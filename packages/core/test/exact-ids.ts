import { Environment } from "@vibest/schema/environment"
import type { Id as HarnessId } from "@vibest/schema/harness"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { Effect } from "effect"

import type { NewSession } from "../src/database/rows.ts"
import type { HarnessesDomain } from "../src/plugin/domains.ts"
import { onEnvironment } from "../src/project/info.ts"
import type { ProjectStore } from "../src/project/store.ts"
import type { Interface as Sessions } from "../src/session.ts"
import type { Delivery } from "../src/session/delivery.ts"
import type { SessionStore } from "../src/session/store.ts"

declare const sessions: Sessions
declare const delivery: Delivery.Interface
declare const projectStore: ProjectStore.Interface
declare const sessionStore: SessionStore.Interface
declare const harnesses: HarnessesDomain

const project = "prj_0123456789abABCDEFGHIJ0123"
const session = "ses_0123456789abABCDEFGHIJ0123"

const reference = Session.Ref.make({
  environmentId: Environment.Id.make("b962988c-4340-4b58-b90a-e3052eceb1af"),
  sessionId: Session.Id.make(session),
})

const info = {
  projectId: Project.Id.make(project),
  directory: "/tmp/p",
  archivedAt: null,
  repositories: [],
}

const draft = {
  id: session,
  agent: "general",
  name: "general",
  harnessId: "pi",
  harnessSessionId: null,
  runtime: "herdr",
  terminal: null,
  provider: null,
  model: null,
  status: "unknown" as const,
  startedAt: null,
  exitedAt: null,
  executionState: "none" as const,
  executionPromptedAt: 0,
  createdAt: 0,
  lastActiveAt: 0,
}

const branded = {
  ...draft,
  id: Session.Id.make(session),
} satisfies Omit<NewSession, "projectId">

// @ts-expect-error -- a reference needs resolution before an exact row lookup
sessionStore.getSession(reference)

// @ts-expect-error -- a local send cannot take a cross-environment reference
sessions.send(reference, "hi")

// @ts-expect-error a session reference is not an exact session id
sessions.archive(reference)

// @ts-expect-error a session reference is not an exact session id
sessions.stop(reference, { type: "user" })

// @ts-expect-error a session reference is not an exact session id
sessions.interrupt(reference)

// @ts-expect-error a session reference is not an exact session id
delivery.refused(reference, [])

// @ts-expect-error a raw string is not a project id
projectStore.projectRow(project)

// @ts-expect-error a raw string is not a project id
projectStore.activeProjects(project)

projectStore.projectRow(Project.Id.make(project))

projectStore.activeProjects(Project.Id.make(project))

// @ts-expect-error a raw string is not an environment id
onEnvironment(info, "rack-1")

// @ts-expect-error a new session draft needs an exact session id
sessionStore.insertSession(draft, Project.Id.make(project))

sessionStore.insertSession(branded, Project.Id.make(project))

sessionStore.insertSession(
  branded,
  // @ts-expect-error insertSession refuses an unbranded project id
  project,
)

declare const identity: NonNullable<Effect.Success<ReturnType<typeof sessionStore.sessionIdentity>>>
declare const projectAt: NonNullable<Effect.Success<ReturnType<typeof projectStore.projectAt>>>
declare const projects: Effect.Success<ReturnType<typeof projectStore.listProjects>>
declare const root: Effect.Success<ReturnType<typeof sessionStore.startRoot>>

projectStore.projectRow(identity.projectId)

projectStore.projectRow(projectAt.id)

projectStore.projectRow(projects[0]!.id)

projectStore.projectRow(root.projectId)

sessions.stop(identity.id, { type: "user" })

sessions.stop(root.sessionId, { type: "user" })

const harnessId = harnesses.all[0]?.id
const rawHarness: string | undefined = harnessId
const _harness: HarnessId | undefined = harnessId

// @ts-expect-error a raw string is not a harness id
const _rawAsHarness: HarnessId | undefined = rawHarness

void _harness

void _rawAsHarness
