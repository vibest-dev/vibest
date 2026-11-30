#!/usr/bin/env bun
import * as Logging from "@vibest/client/logging"
import { commands } from "@vibest/plugin-builtins"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { Effect } from "effect"

import * as Platform from "#platform"

import { TypedAhead } from "./ask.ts"
import { userOnly } from "./caller.ts"
import * as Cli from "./cli.ts"
import { clients } from "./client.ts"
import { Commands } from "./commands/commands.ts"
import { materializeEmbedded } from "./embedded-assets.ts"
import { Runtime } from "./framework/runtime.ts"
import { Host } from "./host.ts"
import { ROOT_HELP_FOOTER } from "./root-help.ts"
import { updater } from "./update-check.ts"
import { VERSION } from "./version.ts"

const Handlers = Runtime.handlers(Commands, {
  $: () => import("./commands/handlers/default.ts"),
  daemon: {
    $: () => import("./commands/handlers/daemon/default.ts"),
    restart: () => import("./commands/handlers/daemon/restart.ts"),
    "import-check": () => import("./commands/handlers/daemon/import-check.ts"),
  },
  run: () => import("./commands/handlers/run.ts"),
  send: () => import("./commands/handlers/send.ts"),
  status: () => import("./commands/handlers/status.ts"),
  result: () => import("./commands/handlers/result.ts"),
  interrupt: () => import("./commands/handlers/interrupt.ts"),
  stop: () => import("./commands/handlers/stop.ts"),
  peek: () => import("./commands/handlers/peek.ts"),
  archive: () => import("./commands/handlers/archive.ts"),
  ls: () => import("./commands/handlers/ls.ts"),
  session: {
    link: () => import("./commands/handlers/session/link.ts"),
    unlink: () => import("./commands/handlers/session/unlink.ts"),
  },
  event: {
    list: () => import("./commands/handlers/event/list.ts"),
  },
  harness: {
    list: () => import("./commands/handlers/harness/list.ts"),
    models: () => import("./commands/handlers/harness/models.ts"),
    usage: () => import("./commands/handlers/harness/usage.ts"),
    setup: () => import("./commands/handlers/harness/setup.ts"),
    update: () => import("./commands/handlers/harness/update.ts"),
  },
  agent: {
    list: () => import("./commands/handlers/agent/list.ts"),
    get: () => import("./commands/handlers/agent/get.ts"),
  },
  project: {
    create: () => import("./commands/handlers/project/create.ts"),
    clone: () => import("./commands/handlers/project/clone.ts"),
    add: () => import("./commands/handlers/project/add.ts"),
    move: () => import("./commands/handlers/project/move.ts"),
    archive: () => import("./commands/handlers/project/archive.ts"),
    unarchive: () => import("./commands/handlers/project/unarchive.ts"),
    list: () => import("./commands/handlers/project/list.ts"),
    get: () => import("./commands/handlers/project/get.ts"),
    search: () => import("./commands/handlers/project/search.ts"),
  },
  worktree: {
    list: () => import("./commands/handlers/worktree/list.ts"),
  },
  plugin: {
    list: () => import("./commands/handlers/plugin/list.ts"),
  },
  mcp: {
    list: () => import("./commands/handlers/mcp/list.ts"),
    add: () => import("./commands/handlers/mcp/add.ts"),
    remove: () => import("./commands/handlers/mcp/remove.ts"),
    search: () => import("./commands/handlers/mcp/search.ts"),
    read: () => import("./commands/handlers/mcp/read.ts"),
    call: () => import("./commands/handlers/mcp/call.ts"),
    exec: () => import("./commands/handlers/mcp/exec.ts"),
    auth: {
      start: () => import("./commands/handlers/mcp/auth/start.ts"),
      complete: () => import("./commands/handlers/mcp/auth/complete.ts"),
      "set-token": () => import("./commands/handlers/mcp/auth/set-token.ts"),
      logout: () => import("./commands/handlers/mcp/auth/logout.ts"),
    },
  },
  automation: {
    create: () => import("./commands/handlers/automation/create.ts"),
    list: () => import("./commands/handlers/automation/list.ts"),
    get: () => import("./commands/handlers/automation/get.ts"),
    pause: () => import("./commands/handlers/automation/pause.ts"),
    resume: () => import("./commands/handlers/automation/resume.ts"),
    remove: () => import("./commands/handlers/automation/remove.ts"),
    "run-now": () => import("./commands/handlers/automation/run-now.ts"),
  },
  task: {
    create: () => import("./commands/handlers/task/create.ts"),
    update: () => import("./commands/handlers/task/update.ts"),
    list: () => import("./commands/handlers/task/list.ts"),
    get: () => import("./commands/handlers/task/get.ts"),
  },
  attention: {
    open: () => import("./commands/handlers/attention/open.ts"),
    reply: () => import("./commands/handlers/attention/reply.ts"),
    resolve: () => import("./commands/handlers/attention/resolve.ts"),
    list: () => import("./commands/handlers/attention/list.ts"),
    get: () => import("./commands/handlers/attention/get.ts"),
  },
  onboard: () => import("./commands/handlers/onboard.ts"),
  doctor: () => import("./commands/handlers/doctor.ts"),
  completion: () => import("./commands/handlers/completion.ts"),
  update: () => import("./commands/handlers/update.ts"),
  connect: () => import("./commands/handlers/connect.ts"),
  skill: {
    list: () => import("./commands/handlers/skill/list.ts"),
    get: () => import("./commands/handlers/skill/get.ts"),
    path: () => import("./commands/handlers/skill/path.ts"),
  },
  machine: {
    add: () => import("./commands/handlers/machine/add.ts"),
    list: () => import("./commands/handlers/machine/ls.ts"),
    remove: () => import("./commands/handlers/machine/rm.ts"),
  },
})

const replacements = [...Platform.replacements, Platform.app({ version: VERSION }), Platform.updateCheck(updater)]

Runtime.run(Commands, Handlers, {
  version: VERSION,
  extra: { after: "update", commands: commands(userOnly, clients) },
  rootFooter: ROOT_HELP_FOOTER,
}).pipe(
  Cli.printFailure,
  Effect.provideService(EmbeddedAssets, materializeEmbedded),
  Effect.provide(Layout.layer),
  Effect.provide(Logging.layer),
  Effect.provideService(VibestCommand, Platform.selfCommand),
  Effect.provideService(Host, {
    daemon: Platform.daemon,
    replacements,
    exec: Platform.exec,
    parseJsonc: Platform.parseJsonc,
  }),
  Effect.provide(TypedAhead.layer),
  Effect.provide(Platform.services),
  (program) => Platform.runMain(program, { disableErrorReporting: true, teardown: Cli.teardown }),
)
