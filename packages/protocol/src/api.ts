import { PROTOCOL } from "@vibest/schema/version"
import { HttpApi, OpenApi } from "effect/http-api"

import { AgentGroup, type AgentEndpoint } from "./groups/agent.ts"
import { AttentionGroup, type AttentionEndpoint } from "./groups/attention.ts"
import { AutomationGroup, type AutomationEndpoint } from "./groups/automation.ts"
import { CodeModeGroup, type CodeModeEndpoint } from "./groups/codemode.ts"
import { CommandGroup, type CommandEndpoint } from "./groups/command.ts"
import { CredentialGroup, type CredentialEndpoint } from "./groups/credential.ts"
import { DebugGroup, type DebugEndpoint } from "./groups/debug.ts"
import { DeviceGroup, type DeviceEndpoint } from "./groups/device.ts"
import { EnvironmentGroup, type EnvironmentEndpoint } from "./groups/environment.ts"
import { EventGroup, type EventEndpoint } from "./groups/event.ts"
import { FsGroup, type FsEndpoint } from "./groups/fs.ts"
import { GenerateGroup, type GenerateEndpoint } from "./groups/generate.ts"
import { HarnessGroup, type HarnessEndpoint } from "./groups/harness.ts"
import { HookGroup, type HookEndpoint } from "./groups/hook.ts"
import { InboxGroup, type InboxEndpoint } from "./groups/inbox.ts"
import { IntegrationGroup, type IntegrationEndpoint } from "./groups/integration.ts"
import { IssueGroup, type IssueEndpoint } from "./groups/issue.ts"
import { McpGroup, type McpEndpoint } from "./groups/mcp.ts"
import { PluginGroup, type PluginEndpoint } from "./groups/plugin.ts"
import { ProjectGroup, type ProjectEndpoint } from "./groups/project.ts"
import { RemoteGroup, type RemoteEndpoint } from "./groups/remote.ts"
import { RuntimeGroup, type RuntimeEndpoint } from "./groups/runtime.ts"
import { SecretGroup, type SecretEndpoint } from "./groups/secret.ts"
import { ServerGroup, type ServerEndpoint } from "./groups/server.ts"
import { SessionGroup, type SessionEndpoint } from "./groups/session.ts"
import { UsageGroup, type UsageEndpoint } from "./groups/usage.ts"
import { VcsGroup, type VcsEndpoint } from "./groups/vcs.ts"
import { WebGroup, type WebEndpoint } from "./groups/web.ts"
import { WorkflowGroup, type WorkflowEndpoint } from "./groups/workflow.ts"
import { WorktreeGroup, type WorktreeEndpoint } from "./groups/worktree.ts"
import { DefectMiddleware, RemoteCallsMiddleware, SchemaErrorMiddleware } from "./middleware.ts"
import { withContract } from "./openapi.ts"

const api = HttpApi.make("server")
  .add(ProjectGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(SessionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(InboxGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(HookGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(WorktreeGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AgentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(HarnessGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(RuntimeGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(PluginGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(McpGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(CodeModeGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(CommandGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AutomationGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(WorkflowGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(IntegrationGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(CredentialGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(SecretGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(GenerateGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(IssueGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AttentionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(UsageGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EnvironmentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(RemoteGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EventGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(DebugGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(FsGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(VcsGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(WebGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(DeviceGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .annotateMerge(
    OpenApi.annotations({
      title: "vibest HttpApi",
      version: String(PROTOCOL),
    }),
  )
  .middleware(SchemaErrorMiddleware)
  .add(ServerGroup)

const contract = withContract(api)

export const VibestApi = api.annotateMerge(OpenApi.annotations({ transform: contract }))

export type VibestApi = typeof VibestApi

export type DefinedEndpoint =
  | AgentEndpoint
  | AttentionEndpoint
  | AutomationEndpoint
  | CodeModeEndpoint
  | CommandEndpoint
  | CredentialEndpoint
  | DebugEndpoint
  | DeviceEndpoint
  | EventEndpoint
  | FsEndpoint
  | GenerateEndpoint
  | HarnessEndpoint
  | HookEndpoint
  | InboxEndpoint
  | IntegrationEndpoint
  | IssueEndpoint
  | EnvironmentEndpoint
  | McpEndpoint
  | PluginEndpoint
  | ProjectEndpoint
  | RemoteEndpoint
  | RuntimeEndpoint
  | SecretEndpoint
  | ServerEndpoint
  | SessionEndpoint
  | UsageEndpoint
  | VcsEndpoint
  | WebEndpoint
  | WorkflowEndpoint
  | WorktreeEndpoint
