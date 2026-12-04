import { PROTOCOL } from "@vibest/schema/version"
import { HttpApi, OpenApi } from "effect/http-api"

import { AgentGroup } from "./groups/agent.ts"
import { AttentionGroup } from "./groups/attention.ts"
import { AutomationGroup } from "./groups/automation.ts"
import { CodeModeGroup } from "./groups/codemode.ts"
import { CredentialGroup } from "./groups/credential.ts"
import { EventGroup } from "./groups/event.ts"
import { GenerateGroup } from "./groups/generate.ts"
import { HarnessGroup } from "./groups/harness.ts"
import { HookGroup } from "./groups/hook.ts"
import { InboxGroup } from "./groups/inbox.ts"
import { IntegrationGroup } from "./groups/integration.ts"
import { IssueGroup } from "./groups/issue.ts"
import { MachineGroup } from "./groups/machine.ts"
import { McpGroup } from "./groups/mcp.ts"
import { PluginGroup } from "./groups/plugin.ts"
import { ProjectGroup } from "./groups/project.ts"
import { RemoteGroup } from "./groups/remote.ts"
import { RuntimeGroup } from "./groups/runtime.ts"
import { SecretGroup } from "./groups/secret.ts"
import { ServerGroup } from "./groups/server.ts"
import { SessionGroup } from "./groups/session.ts"
import { SubscriptionGroup } from "./groups/subscription.ts"
import { WatchGroup } from "./groups/watch.ts"
import { WorktreeGroup } from "./groups/worktree.ts"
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
  .annotateMerge(
    OpenApi.annotations({
      title: "vibest HttpApi",
      version: String(PROTOCOL),
    }),
  )
  .middleware(SchemaErrorMiddleware)

export type VibestApi = typeof VibestApi
