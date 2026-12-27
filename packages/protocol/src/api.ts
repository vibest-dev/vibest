import { HarnessTools } from "@vibest/schema/harness-tools"
import { PROTOCOL } from "@vibest/schema/version"
import { HttpApi, OpenApi } from "effect/http-api"

import type { DefinedEndpoints } from "./endpoint.ts"
import { AgentGroup } from "./groups/agent.ts"
import { AttentionGroup } from "./groups/attention.ts"
import { AutomationGroup } from "./groups/automation.ts"
import { CodeModeGroup } from "./groups/codemode.ts"
import { CommandGroup } from "./groups/command.ts"
import { CredentialGroup } from "./groups/credential.ts"
import { DebugGroup } from "./groups/debug.ts"
import { DeviceGroup } from "./groups/device.ts"
import { EnvironmentGroup } from "./groups/environment.ts"
import { EventGroup } from "./groups/event.ts"
import { FsGroup } from "./groups/fs.ts"
import { GenerateGroup } from "./groups/generate.ts"
import { HarnessGroup } from "./groups/harness.ts"
import { HookGroup } from "./groups/hook.ts"
import { InboxGroup } from "./groups/inbox.ts"
import { IntegrationGroup } from "./groups/integration.ts"
import { IssueGroup } from "./groups/issue.ts"
import { McpGroup } from "./groups/mcp.ts"
import { PluginGroup } from "./groups/plugin.ts"
import { ProjectGroup } from "./groups/project.ts"
import { RemoteGroup } from "./groups/remote.ts"
import { RuntimeGroup } from "./groups/runtime.ts"
import { SecretGroup } from "./groups/secret.ts"
import { ServerGroup } from "./groups/server.ts"
import { SessionGroup } from "./groups/session.ts"
import { UsageGroup } from "./groups/usage.ts"
import { VcsGroup } from "./groups/vcs.ts"
import { WebGroup } from "./groups/web.ts"
import { WorkflowGroup } from "./groups/workflow.ts"
import { WorktreeGroup } from "./groups/worktree.ts"
import { DefectMiddleware, RemoteCallsMiddleware, SchemaErrorMiddleware } from "./middleware.ts"
import { withContract } from "./openapi.ts"

const groups = [
  ProjectGroup,
  SessionGroup,
  InboxGroup,
  HookGroup,
  WorktreeGroup,
  AgentGroup,
  HarnessGroup,
  RuntimeGroup,
  PluginGroup,
  McpGroup,
  CodeModeGroup,
  CommandGroup,
  AutomationGroup,
  WorkflowGroup,
  IntegrationGroup,
  CredentialGroup,
  SecretGroup,
  GenerateGroup,
  IssueGroup,
  AttentionGroup,
  UsageGroup,
  EnvironmentGroup,
  RemoteGroup,
  EventGroup,
  DebugGroup,
  FsGroup,
  VcsGroup,
  WebGroup,
  DeviceGroup,
] as const

const api = HttpApi.make("server")
  .add(...groups)
  .middleware(RemoteCallsMiddleware)
  .middleware(DefectMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "vibest HttpApi",
      version: String(PROTOCOL),
    }),
  )
  .annotate(HttpApi.AdditionalSchemas, HarnessTools.SCHEMAS)
  .middleware(SchemaErrorMiddleware)
  .add(ServerGroup)

const contract = withContract(api)

export const VibestApi = api.annotateMerge(OpenApi.annotations({ transform: contract }))

export type VibestApi = typeof VibestApi

export type DefinedEndpoint = DefinedEndpoints<(typeof groups)[number] | typeof ServerGroup>
