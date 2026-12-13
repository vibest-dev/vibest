import type { Id as HarnessId } from "@vibest/schema/harness"
import { Project } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"

import type { HarnessesDomain } from "./plugin/domains.ts"
import { onMachine } from "./project/info.ts"
import type { ProjectStore } from "./project/store.ts"
import type { Interface as Sessions } from "./session.ts"

declare const sessions: Sessions
declare const projectStore: ProjectStore.Interface
declare const harnesses: HarnessesDomain

const reference = Session.Reference.make("ses_ab12")
const project = "prj_0123456789abABCDEFGHIJ0123"

const info = {
  projectId: Project.Id.make(project),
  directory: "/tmp/p",
  archivedAt: null,
  repositories: [],
}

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

const harnessId = harnesses.all[0]?.id
const rawHarness: string | undefined = harnessId
const _harness: HarnessId | undefined = harnessId

// @ts-expect-error a raw string is not a harness id
const _rawAsHarness: HarnessId | undefined = rawHarness

void _harness

void _rawAsHarness
