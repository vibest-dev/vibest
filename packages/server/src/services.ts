import { AttentionStore } from "@vibest/core/attention/store"
import { AttentionUi } from "@vibest/core/attention/ui"
import { Automation, AutomationStore } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { Admission } from "@vibest/core/dispatch/admission"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { Route } from "@vibest/core/dispatch/route"
import { Harness } from "@vibest/core/harness"
import { Integration } from "@vibest/core/harness/integration"
import { Harnesses } from "@vibest/core/harness/registry"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { HarnessWarmUp } from "@vibest/core/harness/warm-up"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Integrations } from "@vibest/core/integration/integration"
import { IssueStore } from "@vibest/core/issue/store"
import { Edges } from "@vibest/core/machine/edges"
import { Inbound } from "@vibest/core/machine/inbound"
import { Machines } from "@vibest/core/machine/machines"
import { Remote } from "@vibest/core/machine/remote"
import { Mcp } from "@vibest/core/mcp"
import { Plugins } from "@vibest/core/plugin"
import * as PluginHost from "@vibest/core/plugin/host"
import { Project } from "@vibest/core/project"
import { ProjectArchive } from "@vibest/core/project/archive"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import { Credential } from "@vibest/core/provider/credential"
import { Generate } from "@vibest/core/provider/generate"
import { Provider } from "@vibest/core/provider/provider"
import { RemoteStore } from "@vibest/core/remote/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Secret } from "@vibest/core/secret/secret"
import { Session } from "@vibest/core/session"
import { Archive } from "@vibest/core/session/archive"
import { Delivery } from "@vibest/core/session/delivery"
import { SessionLaunch } from "@vibest/core/session/entry"
import { Executions } from "@vibest/core/session/executions"
import { Exits } from "@vibest/core/session/exits"
import { Launcher } from "@vibest/core/session/launcher"
import { SessionLive } from "@vibest/core/session/live"
import { SessionLocks } from "@vibest/core/session/locks"
import { Reconcile } from "@vibest/core/session/reconcile"
import { SessionStore } from "@vibest/core/session/store"
import { Typed } from "@vibest/core/session/typed"
import { Update } from "@vibest/core/session/update"
import { ToolOutput } from "@vibest/core/tool-output"
import { Git } from "@vibest/core/worktree/git"
import { LayerNode } from "@vibest/util/layer-node"

import { EventFeed } from "./event-feed.ts"
import * as Listing from "./listing.ts"
import { Load } from "./machine/load.ts"
import { Relay } from "./machine/relay.ts"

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
  InboxStore.node,
  RemoteStore.node,
  Harness.node,
  Project.node,
  Inbox.node,
  Subscriptions.node,
  Plugins.node,
  HarnessWarmUp.node,
  Mcp.node,
  ToolOutput.node,
  CodeMode.node,
  AutomationStore.node,
  Automation.node,
  Credential.node,
  Provider.node,
  Integrations.node,
  Secret.node,
  Generate.node,
  ProjectArchive.node,
  IssueStore.node,
  AttentionStore.node,
  AttentionUi.node,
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
  Machines.node,
  Relay.node,
  Remote.node,
  Edges.node,
  Route.node,
  PluginHost.node,
  Listing.node,
  EventFeed.node,
])
