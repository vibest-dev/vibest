import type { Id as HarnessId } from "@vibest/schema/harness"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"

import type { NewSession } from "./database/rows.ts"
import type { HarnessesDomain } from "./plugin/domains.ts"
import { onMachine } from "./project/info.ts"
import type { ProjectStore } from "./project/store.ts"
import type { Interface as Sessions } from "./session.ts"
import type { SessionStore } from "./session/store.ts"

declare const sessions: Sessions
declare const projectStore: ProjectStore.Interface
declare const sessionStore: SessionStore.Interface
declare const harnesses: HarnessesDomain

const reference = Session.Reference.make("ses_ab12")
const project = "prj_0123456789abABCDEFGHIJ0123"
const session = "ses_0123456789abABCDEFGHIJ0123"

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

const asDraft = (row: Omit<NewSession, "projectId">) => row

const insert = (row: Omit<NewSession, "projectId">, projectId: Project.Id) => sessionStore.insertSession(row, projectId)

// @ts-expect-error a session reference is not an exact session id
sessions.archive(reference)

// @ts-expect-error a session reference is not an exact session id
sessions.stop(reference, { type: "user" })

// @ts-expect-error a session reference is not an exact session id
sessions.interrupt(reference)

// @ts-expect-error a session reference is not an exact session id
sessions.typeTaken(reference, [])

// @ts-expect-error a raw string is not a project id
projectStore.projectRow(project)

// @ts-expect-error a raw string is not a project id
projectStore.activeProjects(project)

projectStore.projectRow(Project.Id.make(project))

projectStore.activeProjects(Project.Id.make(project))

// @ts-expect-error a raw string is not a machine name
onMachine(info, "rack-1")

// @ts-expect-error a new session draft needs an exact session id
asDraft(draft)

insert(
  {
    ...draft,
    id: Session.Id.make(session),
  },
  Project.Id.make(project),
)

insert(
  {
    ...draft,
    id: Session.Id.make(session),
  },
  // @ts-expect-error insertSession refuses an unbranded project id
  project,
)

const harnessId = harnesses.all[0]?.id
const rawHarness: string | undefined = harnessId
const _harness: HarnessId | undefined = harnessId

// @ts-expect-error a raw string is not a harness id
const _rawAsHarness: HarnessId | undefined = rawHarness

void _harness

void _rawAsHarness
