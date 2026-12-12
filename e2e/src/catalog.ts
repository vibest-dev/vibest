import type { Check } from "./check.ts"
import agents from "./scenarios/agents.ts"
import agy from "./scenarios/agy.ts"
import auth from "./scenarios/auth.ts"
import automation from "./scenarios/automation.ts"
import codemode from "./scenarios/codemode.ts"
import gaps from "./scenarios/coverage.ts"
import delivery from "./scenarios/delivery.ts"
import entrySession from "./scenarios/entry.ts"
import exits from "./scenarios/exits.ts"
import harness from "./scenarios/harness.ts"
import hcTerminals from "./scenarios/hc-terminals.ts"
import hc from "./scenarios/hc.ts"
import inbox from "./scenarios/inbox.ts"
import integration from "./scenarios/integration.ts"
import issueAttention from "./scenarios/issue-attention.ts"
import links from "./scenarios/links.ts"
import machinesHerdr from "./scenarios/machines-herdr.ts"
import machinesRepositories from "./scenarios/machines-repositories.ts"
import machinesSessions from "./scenarios/machines-sessions.ts"
import machinesStates from "./scenarios/machines-states.ts"
import machines from "./scenarios/machines.ts"
import opencode from "./scenarios/opencode.ts"
import plugins from "./scenarios/plugins.ts"
import project from "./scenarios/project.ts"
import restartEntry from "./scenarios/restart-entry.ts"
import restartHc from "./scenarios/restart-hc.ts"
import restart from "./scenarios/restart.ts"
import rex from "./scenarios/rex.ts"
import routing from "./scenarios/routing.ts"
import secrets from "./scenarios/secrets.ts"
import server from "./scenarios/server.ts"
import sessions from "./scenarios/sessions.ts"
import start from "./scenarios/start.ts"
import steer from "./scenarios/steer.ts"
import terminalStatus from "./scenarios/terminal-status.ts"
import update from "./scenarios/update.ts"

export const areas = {
  agents,
  agy,
  server,
  project: [...project, ...issueAttention],
  plugins,
  harness: [...harness, ...gaps.harness],
  integration,
  update: [...update, ...gaps.update],
  start,
  inbox,
  exits: [...exits, ...gaps.exits],
  restart: [...restart, ...restartEntry, ...restartHc],
  hc: [...hc, ...hcTerminals],
  rex,
  opencode,
  sessions,
  delivery: [...delivery, ...steer, ...links, ...gaps.delivery],
  routing,
  entry: entrySession,
  machines: [
    ...machines,
    ...machinesSessions,
    ...machinesRepositories,
    ...machinesStates,
    ...machinesHerdr,
    ...gaps.machines,
  ],
  "terminal-status": terminalStatus,
  auth,
  secrets,
  codemode: [...codemode, ...gaps.codemode],
  automation: [...automation, ...gaps.automation],
} satisfies Record<string, ReadonlyArray<Check>>

export const checks = Object.entries(areas).flatMap(([area, list]) =>
  list.map((check) => ({ area, check, id: check.id })),
)
