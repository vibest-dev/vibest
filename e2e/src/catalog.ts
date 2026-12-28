import type { Check } from "./check.ts"
import agents from "./scenarios/agents.ts"
import agy from "./scenarios/agy.ts"
import auth from "./scenarios/auth.ts"
import automation from "./scenarios/automation.ts"
import bot from "./scenarios/bot.ts"
import chat from "./scenarios/chat.ts"
import codemode from "./scenarios/codemode.ts"
import gaps from "./scenarios/coverage.ts"
import delivery from "./scenarios/delivery.ts"
import entrySession from "./scenarios/entry.ts"
import exits from "./scenarios/exits.ts"
import harness from "./scenarios/harness.ts"
import hcPi from "./scenarios/hc-pi.ts"
import hcTerminals from "./scenarios/hc-terminals.ts"
import hc from "./scenarios/hc.ts"
import herdrApp from "./scenarios/herdr-app.ts"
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
import questions from "./scenarios/questions.ts"
import restartEntry from "./scenarios/restart-entry.ts"
import restartHc from "./scenarios/restart-hc.ts"
import restartIdle from "./scenarios/restart-idle.ts"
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

type Group = { readonly source: string; readonly checks: ReadonlyArray<Check> }

const area = (first: Group, ...rest: Array<Group>) => ({
  sources: [first.source, ...rest.map((group) => group.source)] as const,
  checks: [first, ...rest].flatMap((group) => group.checks),
})

export const areas = {
  agents: area(agents),
  agy: area(agy),
  server: area(server),
  project: area(project, issueAttention),
  plugins: area(plugins),
  harness: area(harness, gaps("harness")),
  integration: area(integration),
  update: area(update, herdrApp, gaps("update")),
  start: area(start),
  inbox: area(inbox),
  exits: area(exits),
  restart: area(restart, restartEntry, restartHc, restartIdle),
  hc: area(hc, hcTerminals, hcPi),
  rex: area(rex),
  opencode: area(opencode),
  questions: area(questions, bot),
  sessions: area(sessions),
  delivery: area(delivery, steer, links, gaps("delivery")),
  routing: area(routing),
  entry: area(entrySession),
  machines: area(machines, machinesSessions, machinesRepositories, machinesStates, machinesHerdr, gaps("machines")),
  "terminal-status": area(terminalStatus, chat),
  auth: area(auth),
  secrets: area(secrets),
  codemode: area(codemode, gaps("codemode")),
  automation: area(automation, gaps("automation")),
}

export const checks = Object.entries(areas).flatMap(([area, { sources, checks }]) =>
  checks.map((check) => ({ area, check, id: check.id, sources })),
)
