import { PROTOCOL } from "@vibest/schema/version"
import { HttpApi, OpenApi } from "effect/http-api"

import { AgentGroup, type AgentEndpoint } from "./groups/agent.ts"
import { AttentionGroup, type AttentionEndpoint } from "./groups/attention.ts"
import { AutomationGroup, type AutomationEndpoint } from "./groups/automation.ts"
import { CodeModeGroup, type CodeModeEndpoint } from "./groups/codemode.ts"
import { CredentialGroup, type CredentialEndpoint } from "./groups/credential.ts"
import { DebugGroup, type DebugEndpoint } from "./groups/debug.ts"
import { EventGroup, type EventEndpoint } from "./groups/event.ts"
import { GenerateGroup, type GenerateEndpoint } from "./groups/generate.ts"
import { HarnessGroup, type HarnessEndpoint } from "./groups/harness.ts"
import { HookGroup, type HookEndpoint } from "./groups/hook.ts"
import { InboxGroup, type InboxEndpoint } from "./groups/inbox.ts"
import { IntegrationGroup, type IntegrationEndpoint } from "./groups/integration.ts"
import { IssueGroup, type IssueEndpoint } from "./groups/issue.ts"
import { MachineGroup, type MachineEndpoint } from "./groups/machine.ts"
import { McpGroup, type McpEndpoint } from "./groups/mcp.ts"
import { PluginGroup, type PluginEndpoint } from "./groups/plugin.ts"
import { ProjectGroup, type ProjectEndpoint } from "./groups/project.ts"
import { RemoteGroup, type RemoteEndpoint } from "./groups/remote.ts"
import { RuntimeGroup, type RuntimeEndpoint } from "./groups/runtime.ts"
import { SecretGroup, type SecretEndpoint } from "./groups/secret.ts"
import { ServerGroup, type ServerEndpoint } from "./groups/server.ts"
import { SessionGroup, type SessionEndpoint } from "./groups/session.ts"
import { SubscriptionGroup, type SubscriptionEndpoint } from "./groups/subscription.ts"
import { WatchGroup, type WatchEndpoint } from "./groups/watch.ts"
import { WorktreeGroup, type WorktreeEndpoint } from "./groups/worktree.ts"
import { SchemaErrorMiddleware } from "./middleware.ts"

export const VibestApi = HttpApi.make("server")
  .add(ServerGroup)
  .add(ProjectGroup)
  .add(SessionGroup)
  .add(InboxGroup)
  .add(HookGroup)
  .add(WorktreeGroup)
  .add(AgentGroup)
  .add(HarnessGroup)
  .add(RuntimeGroup)
  .add(PluginGroup)
  .add(McpGroup)
  .add(CodeModeGroup)
  .add(AutomationGroup)
  .add(IntegrationGroup)
  .add(CredentialGroup)
  .add(SecretGroup)
  .add(GenerateGroup)
  .add(IssueGroup)
  .add(AttentionGroup)
  .add(SubscriptionGroup)
  .add(MachineGroup)
  .add(RemoteGroup)
  .add(EventGroup)
  .add(WatchGroup)
  .add(DebugGroup)
  .annotateMerge(
    OpenApi.annotations({
      title: "vibest HttpApi",
      version: String(PROTOCOL),
    }),
  )
  .middleware(SchemaErrorMiddleware)

export type VibestApi = typeof VibestApi

export type DefinedEndpoint =
  | AgentEndpoint
  | AttentionEndpoint
  | AutomationEndpoint
  | CodeModeEndpoint
  | CredentialEndpoint
  | DebugEndpoint
  | EventEndpoint
  | GenerateEndpoint
  | HarnessEndpoint
  | HookEndpoint
  | InboxEndpoint
  | IntegrationEndpoint
  | IssueEndpoint
  | MachineEndpoint
  | McpEndpoint
  | PluginEndpoint
  | ProjectEndpoint
  | RemoteEndpoint
  | RuntimeEndpoint
  | SecretEndpoint
  | ServerEndpoint
  | SessionEndpoint
  | SubscriptionEndpoint
  | WatchEndpoint
  | WorktreeEndpoint
