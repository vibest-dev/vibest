import { AttentionStore } from "@vibest/core/attention/store"
import { AttentionUi } from "@vibest/core/attention/ui"
import { Automation, AutomationStore, GoOn } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { Admission } from "@vibest/core/dispatch/admission"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { Route } from "@vibest/core/dispatch/route"
import { Edges } from "@vibest/core/environment/edges"
import { Environments } from "@vibest/core/environment/environments"
import { Inbound } from "@vibest/core/environment/inbound"
import { Remote } from "@vibest/core/environment/remote"
import { Files } from "@vibest/core/files"
import { Harness } from "@vibest/core/harness"
import { Integration } from "@vibest/core/harness/integration"
import { Harnesses } from "@vibest/core/harness/registry"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { HarnessWarmUp } from "@vibest/core/harness/warm-up"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Integrations } from "@vibest/core/integration/integration"
import { IssueStore } from "@vibest/core/issue/store"
import { Location } from "@vibest/core/location"
import { Mcp } from "@vibest/core/mcp"
import { defaultsNode, Plugins } from "@vibest/core/plugin"
import * as PluginHost from "@vibest/core/plugin/host"
import { Project } from "@vibest/core/project"
import { ProjectArchive } from "@vibest/core/project/archive"
import { ProjectRefresh } from "@vibest/core/project/refresh"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { ProjectSuggestions } from "@vibest/core/project/suggestions"
import { Credential } from "@vibest/core/provider/credential"
import { Generate } from "@vibest/core/provider/generate"
import { Provider } from "@vibest/core/provider/provider"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { Session } from "@vibest/core/session"
import { Archive } from "@vibest/core/session/archive"
import { SessionChat } from "@vibest/core/session/chat"
import { Delivery } from "@vibest/core/session/delivery"
import { SessionLaunch } from "@vibest/core/session/entry"
import { Executions } from "@vibest/core/session/executions"
import { Exits } from "@vibest/core/session/exits"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { Launcher } from "@vibest/core/session/launcher"
import { SessionLive } from "@vibest/core/session/live"
import { SessionLocks } from "@vibest/core/session/locks"
import { Reconcile } from "@vibest/core/session/reconcile"
import { SessionRequests } from "@vibest/core/session/requests"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Typed } from "@vibest/core/session/typed"
import { Update } from "@vibest/core/session/update"
import { SessionWriting } from "@vibest/core/session/writing"
import { ToolOutput } from "@vibest/core/tool-output"
import { Vcs } from "@vibest/core/vcs"
import { Workflow, WorkflowEngine, WorkflowStore } from "@vibest/core/workflow"
import { Git } from "@vibest/core/worktree/git"
import { LayerNode } from "@vibest/util/layer-node"

import { Guests } from "./environment/guests.ts"
import { Load } from "./environment/load.ts"
import { Relay } from "./environment/relay.ts"
import { EventFeed } from "./event-feed.ts"
import * as Listing from "./listing.ts"
import { PushNotifier } from "./push/notifier.ts"

export const services = LayerNode.group([
  Bus.node,
  Admission.node,
  SessionLive.node,
  Drain.node,
  Harnesses.node,
  Runtimes.node,
  Database.node,
  ProjectStore.node,
  SessionStore.node,
  HarnessStates.node,
  InboxStore.node,
  RemoteStore.node,
  Harness.node,
  Project.node,
  Location.node,
  Files.node,
  Vcs.node,
  Sends.node,
  SessionChat.node,
  Transcript.node,
  SessionWriting.node,
  SessionRequests.node,
  Inbox.node,
  Subscriptions.node,
  Plugins.node,
  defaultsNode,
  HarnessWarmUp.node,
  Mcp.node,
  ToolOutput.node,
  CodeMode.node,
  AutomationStore.node,
  Automation.node,
  GoOn.node,
  WorkflowStore.node,
  Workflow.node,
  WorkflowEngine.node,
  Credential.node,
  Provider.node,
  Integrations.node,
  Secret.node,
  Generate.node,
  ProjectArchive.node,
  ProjectRefresh.node,
  ProjectSuggestions.node,
  IssueStore.node,
  AttentionStore.node,
  AttentionUi.node,
  PushNotifier.node,
  RepositoryUrl.node,
  Git.node,
  SessionLocks.node,
  Executions.node,
  Typed.node,
  Launcher.node,
  Dispatch.node,
  Archive.node,
  Delivery.node,
  Exits.node,
  Reconcile.node,
  Update.node,
  Session.node,
  Integration.node,
  Inbound.node,
  SessionLaunch.node,
  Load.node,
  Guests.node,
  Environments.node,
  Relay.node,
  Remote.node,
  Edges.node,
  Route.node,
  PluginHost.node,
  Listing.node,
  EventFeed.node,
])
