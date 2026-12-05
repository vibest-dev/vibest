import type { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import type { VibestApi } from "./api.ts"

type Access = "open" | "session" | "agent" | "owner" | "user" | "cli" | "self" | "remote"

type ApiGroups<A> = A extends HttpApi.HttpApi<infer _Id, infer G> ? G : never

export type EndpointId = HttpApiEndpoint.Identifier<HttpApiGroup.Endpoints<ApiGroups<VibestApi>>>

export const ACCESS = {
  "daemon.ping": ["open", "remote"],
  "server.concurrency": "open",
  "server.requests": "open",
  "daemon.stop": "cli",
  "project.open": ["user", "remote"],
  "project.create": "user",
  "project.move": "user",
  "project.archive": "user",
  "project.list": "user",
  "project.info": "agent",
  "project.search": "agent",
  "project.clone": ["agent", "remote"],
  "session.list": ["agent", "remote"],
  "session.get": ["agent", "remote"],
  "session.peek": ["owner", "remote"],
  "session.run": "agent",
  "session.launch": ["user", "remote"],
  "session.attach": "cli",
  "session.claim": "cli",
  "session.send": ["owner", "session", "remote"],
  "session.interrupt": ["owner", "remote"],
  "session.stop": ["owner", "remote"],
  "session.handoff": "owner",
  "session.archive": ["owner", "remote"],
  "session.link": "agent",
  "session.unlink": "agent",
  "session.seen": "user",
  "inbox.take": "session",
  "inbox.wait": "session",
  "inbox.subscribe": "session",
  "hook.ready": "session",
  "hook.prompt": "session",
  "hook.executionEnd": "session",
  "hook.guard": "session",
  "worktree.list": ["open", "remote"],
  "agent.list": ["open", "remote"],
  "agent.outdated": "user",
  "agent.restart": "user",
  "harness.list": ["open", "remote"],
  "harness.setup": "user",
  "harness.install": "user",
  "runtime.doctor": "open",
  "plugin.list": "open",
  "mcp.list": "agent",
  "mcp.add": "user",
  "mcp.remove": "user",
  "mcp.connect": "agent",
  "mcp.disconnect": "agent",
  "mcp.tools": "agent",
  "mcp.search": "agent",
  "mcp.describe": "agent",
  "mcp.call": "agent",
  "mcp.events": "agent",
  "mcp.skills": "agent",
  "mcp.read": "agent",
  "codemode.execute": "agent",
  "codemode.declarations": "agent",
  "subscription.list": "open",
  "machine.list": "user",
  "machine.add": "user",
  "machine.load": ["cli", "remote"],
  "machine.remove": "user",
  "remote.hello": "remote",
  "remote.sessionSync": "remote",
  "remote.sessionReconcile": "remote",
  "remote.outbox": "remote",
  "remote.ack": "remote",
  "remote.link": "remote",
  "remote.unlink": "remote",
  "event.subscribe": "user",
  "watch.subscribe": ["user", "remote"],
  "integration.list": "agent",
  "integration.connectKey": "user",
  "integration.oauthConnect": "user",
  "integration.oauthStatus": "user",
  "integration.oauthComplete": "user",
  "integration.oauthCancel": "user",
  "experimental.generate.decisions": "agent",
  "credential.list": "agent",
  "credential.activate": "user",
  "credential.remove": "user",
  "secret.list": "agent",
  "secret.set": "user",
  "secret.remove": "user",
  "secret.reveal": "user",
  "secret.read": "agent",
  "secret.write": "agent",
  "automation.create": "agent",
  "automation.list": "agent",
  "automation.get": "agent",
  "automation.pause": "agent",
  "automation.resume": "agent",
  "automation.update": "agent",
  "automation.remove": "agent",
  "automation.tick": "agent",
  "automation.runNow": "agent",
  "issue.create": "agent",
  "issue.update": "agent",
  "issue.list": "agent",
  "issue.get": "agent",
  "attention.open": "agent",
  "attention.reply": "user",
  "attention.resolve": "agent",
  "attention.list": "agent",
} as const satisfies Record<EndpointId, Access | readonly Access[]>

const kindsOf = (access: Access | readonly Access[]): ReadonlyArray<Access> => [access].flat()

const callsFor = (kind: Access): ReadonlyArray<string> =>
  Object.entries(ACCESS)
    .filter(([, access]) => kindsOf(access).includes(kind))
    .map(([method]) => method)

export const UI_CALLS: ReadonlySet<string> = new Set([
  ...callsFor("user"),
  "session.send",
  "session.link",
  "session.unlink",
  "session.interrupt",
  "session.stop",
  "session.archive",
  "session.peek",
  "session.get",
  "harness.list",
  "agent.list",
])

export const REMOTE_CALLS: ReadonlySet<string> = new Set(callsFor("remote"))

export const FORWARDED_CALLS: ReadonlySet<string> = new Set(
  [...REMOTE_CALLS].filter(
    (method) =>
      method !== "daemon.ping" &&
      method !== "harness.list" &&
      method !== "agent.list" &&
      method !== "machine.load" &&
      method !== "worktree.list" &&
      method !== "project.clone" &&
      method !== "project.open" &&
      method !== "session.launch" &&
      method !== "watch.subscribe" &&
      !method.startsWith("remote."),
  ),
)
