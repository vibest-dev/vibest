import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { runVibest } from "@vibest/testkit/fakes"
import { entryOn, repoStack } from "@vibest/testkit/machines-fakes"
import { Effect, type Schema } from "effect"

import * as Platform from "#platform"

type Ran = { readonly code: number; readonly stdout: string; readonly stderr: string }

type Json = Schema.JsonObject

type Case = {
  readonly name: string
  readonly argv: (ids: Ids) => ReadonlyArray<string>
  readonly as?: "entry"
  readonly stdin?: string
  readonly check: (ran: Ran, out: Json, ids: Ids) => void | Promise<void>
}

type Ids = Record<string, string> & { readonly entry: string; readonly project: string }

const json = (text: string): Json => (text.trim() === "" ? {} : (JSON.parse(text) as Json))

const listed = (out: Json, key: string, value: string | undefined) =>
  Array.isArray(out.data) && (out.data as ReadonlyArray<Json>).some((row) => row[key] === value)

const ok = (ran: Ran) => assert.strictEqual(ran.code, 0, ran.stderr)

const refused = (code: number, tag: string) => (ran: Ran) => {
  assert.strictEqual(ran.code, code, ran.stdout)
  assert.strictEqual(ran.stdout, "")
  assert.match(ran.stderr, new RegExp(`^${tag}`))
}

const cases: ReadonlyArray<Case> = [
  {
    name: "ls as the user lists the root session",
    argv: () => ["ls", "--stopped"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.isTrue(listed(out, "sessionId", ids.entry))
    },
  },
  {
    name: "run from an agent starts a child of that session, with repeatable link flags",
    argv: (ids) => [
      "run",
      "--agent",
      "general",
      "--from",
      ids.entry,
      "--to",
      ids.entry,
      "--with",
      ids.entry,
      "--",
      "build the thing",
    ],
    as: "entry",
    check: (ran, out, ids) => {
      ok(ran)
      assert.match(String(out.sessionId), /^ses_/)
      ids.child = String(out.sessionId)
    },
  },
  {
    name: "send from an agent takes text after -- that starts with -",
    argv: (ids) => ["send", ids.child!, "--", "-hello there"],
    as: "entry",
    check: (ran, out, ids) => {
      ok(ran)
      assert.strictEqual(out.sessionId, ids.child)
    },
  },
  {
    name: "result names the session",
    argv: (ids) => ["result", ids.child!],
    check: (ran, out, ids) => {
      ok(ran)
      const session = out.session as Json
      assert.strictEqual(session.sessionId, ids.child)
      assert.deepInclude(session.to as Schema.JsonArray, { sessionId: ids.entry })
    },
  },
  {
    name: "result of a missing session is the server's tagged error with its next step",
    argv: () => ["result", "ses_nope"],
    check: (ran) => {
      refused(1, "SessionNotFound: ")(ran)
      assert.include(ran.stderr, "\nNext")
    },
  },
  {
    name: "session link of two ids links them both ways",
    argv: (ids) => ["session", "link", ids.entry, ids.child!],
    check: (ran, out) => {
      ok(ran)
      assert.lengthOf(out.edges as Schema.JsonArray, 2)
    },
  },
  {
    name: "session unlink --to removes one direction",
    argv: (ids) => ["session", "unlink", "--to", ids.child!, ids.entry],
    check: ok,
  },
  {
    name: "session link --chain links in order",
    argv: (ids) => ["session", "link", "--chain", ids.entry, ids.child!],
    check: ok,
  },
  {
    name: "session link with --chain and --to is refused before any request",
    argv: (ids) => ["session", "link", "--chain", "--to", ids.child!, ids.entry],
    check: refused(2, "Error: --chain cannot be used with --to"),
  },
  {
    name: "interrupt reaches the handler, which needs the session's runtime",
    argv: (ids) => ["interrupt", ids.child!],
    check: refused(1, "NoRuntime: "),
  },
  {
    name: "archive --keep-worktree reaches the handler, which needs the session's runtime",
    argv: (ids) => ["archive", "--keep-worktree", ids.child!],
    check: refused(1, "NoRuntime: "),
  },
  {
    name: "issue create with every flag",
    argv: (ids) => [
      "issue",
      "create",
      "Ship it",
      "--status",
      "in_progress",
      "--session",
      ids.entry,
      "--artifact",
      "https://example.com/plan",
    ],
    check: (ran, out, ids) => {
      ok(ran)
      assert.deepStrictEqual(
        [out.title, out.number, out.status, out.sessions, out.artifacts],
        ["Ship it", 1, "in_progress", [ids.entry], ["https://example.com/plan"]],
      )
      ids.issue = String(out.issueId)
    },
  },
  {
    name: "issue ls --status filters",
    argv: () => ["issue", "ls", "--status", "in_progress"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.isTrue(listed(out, "issueId", ids.issue))
    },
  },
  {
    name: "issue update with every flag",
    argv: (ids) => [
      "issue",
      "update",
      "I-1",
      "--title",
      "Shipped",
      "--status=done",
      "--add-session",
      ids.child!,
      "--remove-session",
      ids.entry,
      "--add-artifact",
      "https://example.com/notes",
      "--remove-artifact",
      "https://example.com/plan",
    ],
    check: (ran, out, ids) => {
      ok(ran)
      assert.deepStrictEqual(
        [out.title, out.status, out.sessions, out.artifacts],
        ["Shipped", "done", [ids.child], ["https://example.com/notes"]],
      )
    },
  },
  {
    name: "ls --issue lists the sessions of that issue",
    argv: () => ["ls", "--issue", "I-1"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.isTrue(listed(out, "sessionId", ids.child))
      assert.isFalse(listed(out, "sessionId", ids.entry))
    },
  },
  {
    name: "handoff --harness reaches the handler, which needs the session's runtime",
    argv: (ids) => ["handoff", ids.child!, "--harness", "pi"],
    check: refused(1, "NoRuntime: "),
  },
  {
    name: "api calls an operation by id with its fields as flags",
    argv: () => ["api", "issue.get", "--issue-id", "I-1"],
    check: (ran, out, ids) => {
      ok(ran)
      const issue = out.issue as Json
      assert.deepStrictEqual([issue.issueId, issue.status], [ids.issue, "done"])
    },
  },
  {
    name: "attention open from an agent names its session and the issue",
    argv: () => ["attention", "open", "Decide the colour", "--issue", "1"],
    as: "entry",
    check: (ran, out, ids) => {
      ok(ran)
      assert.deepStrictEqual([out.sessionId, out.issueId], [ids.entry, ids.issue])
      ids.attention = String(out.attentionId)
    },
  },
  {
    name: "attention ls --all lists it for the user",
    argv: () => ["attention", "ls", "--all"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.isTrue(listed(out, "attentionId", ids.attention))
    },
  },
  {
    name: "attention resolve with a blank stdin is refused and sends nothing",
    argv: (ids) => ["attention", "resolve", ids.attention!, "-"],
    stdin: "   \n\t",
    check: refused(1, "InvalidInput: the message is empty"),
  },
  {
    name: "attention resolve with a message from stdin answers it",
    argv: (ids) => ["attention", "resolve", ids.attention!, "-"],
    stdin: "blue\n",
    check: (ran, out, ids) => {
      ok(ran)
      const [item] = out.data as ReadonlyArray<Json>
      assert.strictEqual(item?.attentionId, ids.attention)
      assert.isNumber(item?.resolvedAt)
    },
  },
  {
    name: "attention resolve --all answers a page",
    argv: () => ["attention", "resolve", "--all"],
    check: (ran, out) => {
      ok(ran)
      assert.isArray(out.data)
    },
  },
  {
    name: "automation create sends to a session every hour",
    argv: (ids) => [
      "automation",
      "create",
      "nightly",
      "--every",
      "1 hour",
      "--send-to",
      ids.entry,
      "--",
      "check the build",
    ],
    check: (ran, out, ids) => {
      ok(ran)
      assert.deepStrictEqual([out.name, out.status], ["nightly", "active"])
      ids.automation = String(out.automationId)
    },
  },
  {
    name: "automation ls --status --limit filters",
    argv: () => ["automation", "ls", "--status", "active", "--limit", "5"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.isTrue(listed(out, "automationId", ids.automation))
    },
  },
  {
    name: "automation ls --session filters by the session that made it",
    argv: (ids) => ["automation", "ls", "--session", ids.child!],
    check: (ran, out) => {
      ok(ran)
      assert.deepStrictEqual(out.data, [])
    },
  },
  {
    name: "automation run-now runs it",
    argv: (ids) => ["automation", "run-now", ids.automation!],
    check: (ran, out, ids) => {
      ok(ran)
      assert.strictEqual(out.automationId, ids.automation)
    },
  },
  ...(["pause", "resume"] as const).map((verb): Case => ({
    name: `automation ${verb}`,
    argv: (ids) => ["automation", verb, ids.automation!],
    check: (ran, out) => {
      ok(ran)
      assert.strictEqual(out.status, verb === "pause" ? "paused" : "active")
    },
  })),
  {
    name: "automation update changes its schedule in place",
    argv: (ids) => ["automation", "update", ids.automation!, "--every", "2 hours"],
    check: (ran, out, ids) => {
      ok(ran)
      assert.deepStrictEqual([out.automationId, (out.trigger as Json).every], [ids.automation, "2 hours"])
    },
  },
  {
    name: "automation rm prints nothing when vibestd answers nothing",
    argv: (ids) => ["automation", "rm", ids.automation!],
    check: (ran) => {
      ok(ran)
      assert.strictEqual(ran.stdout, "")
    },
  },
  {
    name: "automation get of a removed automation is the tagged error",
    argv: (ids) => ["automation", "get", ids.automation!],
    check: refused(1, "AutomationNotFound: "),
  },
  {
    name: "issue ls --cursor reaches the handler, which refuses a cursor it did not issue",
    argv: () => ["issue", "ls", "--cursor", "bogus"],
    check: refused(1, "InvalidCursor: "),
  },
  {
    name: "harness ls --machine carries the machine, which vibestd looks up",
    argv: () => ["harness", "ls", "--machine", "nowhere"],
    check: refused(1, "MachineNotFound: "),
  },
  {
    name: "agent ls lists the built-in agents without their system prompt",
    argv: () => ["agent", "ls"],
    check: (ran, out) => {
      ok(ran)
      assert.isTrue(listed(out, "agentId", "general"))
      assert.notInclude(ran.stdout, '"system"')
    },
  },
]

describe("the wire: the built vibest against vibestd's own handlers", () => {
  it.live(
    "every command family sends what vibestd decodes and prints what it answers",
    () =>
      Effect.gen(function* () {
        const stack = yield* repoStack()
        const { entryId } = yield* entryOn(stack)
        const ids: Ids = { entry: entryId, project: stack.project }
        const user = { HOME: stack.layout.home, VIBEST_HOME: stack.layout.home }
        const agent = { ...user, VIBEST_SESSION_ID: entryId }

        for (const c of cases) {
          const ran = yield* runVibest(stack.directory, c.as === "entry" ? agent : user, c.argv(ids), c.stdin)
          yield* Effect.promise(async () => c.check(ran, ran.code === 0 ? json(ran.stdout) : {}, ids)).pipe(
            Effect.mapError(() => new Error(c.name)),
            Effect.catchDefect((defect) =>
              Effect.die(new Error(`${c.name}: ${String(defect)}\n${JSON.stringify(ran)}`)),
            ),
          )
        }

        for (const [argv, route] of [
          [["project", "ls"], "/api/project"],
          [["issue", "get", "1"], "/api/issue/I-1"],
        ] as const) {
          const printed = yield* runVibest(stack.directory, user, argv)

          const sent = yield* Effect.promise(() =>
            fetch(`http://vibest${route}`, { unix: stack.layout.socket, headers: cliHeaders(stack.project) }).then(
              (r) => r.text(),
            ),
          )

          assert.strictEqual(printed.stdout, `${sent}\n`, argv.join(" "))
        }
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    60_000,
  )
})
