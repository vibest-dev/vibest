import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, asEntry, asSession, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { session as draftSession } from "@vibest/core/fakes/db"
import { newUuid } from "@vibest/core/fakes/ids"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { Launcher } from "@vibest/core/session/launcher"
import { SessionStore } from "@vibest/core/session/store"
import { peerHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { Project } from "@vibest/schema/project"
import { EdgeChain, EdgeDirected, EdgeMutual } from "@vibest/schema/session"
import { Effect } from "effect"

describe("Session graph links RPC", () => {
  test(
    "run --from/--to/--with and Session.Link / Session.Unlink govern directed messaging and reject invalid edges",
    Effect.gen(function* () {
      const base = yield* client
      const environmentId = (yield* Identity.Service).id
      const remoteId = Environment.Id.make(newUuid())
      const repo = yield* makeRepository
      const otherRepo = yield* makeRepository
      const cli = yield* asCli(base, repo)
      const otherCli = yield* asCli(base, otherRepo)
      const opened = yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })
      const otherOpened = yield* otherCli["server.project"]["project.add"]({ payload: { directory: otherRepo } })
      const fromEntry = yield* asEntry(base, repo)
      const fromOtherEntry = yield* asEntry(base, otherRepo)

      const a = yield* fromEntry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "a" },
      })

      const refA = { environmentId, sessionId: a.sessionId }

      const b = yield* fromEntry["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "b",
          from: [refA],
        },
      })

      const refB = { environmentId, sessionId: b.sessionId }

      const c = yield* fromEntry["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "c",
          to: [refA],
          with: [refB],
        },
      })

      const d = yield* fromEntry["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "d" },
      })

      const refD = { environmentId, sessionId: d.sessionId }

      const otherChild = yield* fromOtherEntry["server.session"]["session.run"]({
        payload: {
          agent: "general",
          callerEnv: {},
          harness: "pi",
          prompt: "other",
        },
      })

      const fromA = yield* asSession(base, a.sessionId)
      const fromB = yield* asSession(base, b.sessionId)
      const fromC = yield* asSession(base, c.sessionId)
      const fromD = yield* asSession(base, d.sessionId)

      yield* fromA["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: b.sessionId },
        payload: { text: "a-to-b" },
      })
      assert.strictEqual(
        (yield* Effect.flip(
          fromB["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: a.sessionId },
            payload: { text: "b-to-a" },
          }),
        ))._tag,
        "Forbidden",
      )
      yield* fromC["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: a.sessionId },
        payload: { text: "c-to-a" },
      })
      assert.strictEqual(
        (yield* Effect.flip(
          fromA["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: c.sessionId },
            payload: { text: "a-to-c" },
          }),
        ))._tag,
        "Forbidden",
      )
      yield* fromC["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: b.sessionId },
        payload: { text: "c-to-b" },
      })
      yield* fromB["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: c.sessionId },
        payload: { text: "b-to-c" },
      })
      assert.strictEqual(
        (yield* Effect.flip(
          fromD["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: a.sessionId },
            payload: { text: "d-to-a" },
          }),
        ))._tag,
        "Forbidden",
      )

      const mutual = yield* cli["server.session"]["session.link"]({
        headers: {},
        payload: { spec: EdgeMutual.make({ sessions: [refA, refD] }) },
      })

      assert.deepStrictEqual(mutual.edges, [
        { from: refA, to: refD },
        { from: refD, to: refA },
      ])
      yield* fromD["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: a.sessionId },
        payload: { text: "d-to-a-now" },
      })
      yield* fromA["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: d.sessionId },
        payload: { text: "a-to-d-now" },
      })

      const idem = yield* cli["server.session"]["session.link"]({
        headers: {},
        payload: { spec: EdgeMutual.make({ sessions: [refA, refD] }) },
      })

      assert.deepStrictEqual(idem.edges, [
        { from: refA, to: refD },
        { from: refD, to: refA },
      ])

      const chain = yield* cli["server.session"]["session.link"]({
        headers: {},
        payload: { spec: EdgeChain.make({ sessions: [refD, refB, refA] }) },
      })

      assert.deepStrictEqual(chain.edges, [
        { from: refD, to: refB },
        { from: refB, to: refA },
      ])
      yield* fromB["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: a.sessionId },
        payload: { text: "b-to-a-chained" },
      })

      yield* cli["server.session"]["session.unlink"]({
        headers: {},
        payload: { spec: EdgeDirected.make({ from: [refD], to: [refA] }) },
      })
      assert.strictEqual(
        (yield* Effect.flip(
          fromD["server.session"]["session.send"]({
            headers: {},
            params: { sessionId: a.sessionId },
            payload: { text: "d-to-a-unlinked" },
          }),
        ))._tag,
        "Forbidden",
      )
      yield* fromA["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: d.sessionId },
        payload: { text: "a-to-d-still-linked" },
      })

      const selfLoop = yield* Effect.flip(
        cli["server.session"]["session.link"]({
          headers: {},
          payload: { spec: EdgeDirected.make({ from: [refA], to: [refA] }) },
        }),
      )

      assert.strictEqual(selfLoop._tag, "Forbidden")

      assert.notStrictEqual(opened.projectId, otherOpened.projectId)

      const crossProject = yield* Effect.flip(
        cli["server.session"]["session.link"]({
          headers: {},
          payload: {
            spec: EdgeDirected.make({ from: [refA], to: [{ environmentId, sessionId: otherChild.sessionId }] }),
          },
        }),
      )

      assert.strictEqual(crossProject._tag, "Forbidden")

      const remoteLinks = yield* Effect.flip(
        fromEntry["server.session"]["session.run"]({
          payload: {
            agent: "general",
            callerEnv: {},
            harness: "pi",
            prompt: "remote",
            environmentId: remoteId,
            with: [refA],
          },
        }),
      )

      assert.strictEqual(remoteLinks._tag, "EnvironmentNotFound")
      assert.include(remoteLinks.message, remoteId)

      const remote = authed(base, peerHeaders(remoteId, { projectId: opened.projectId }))

      const remoteLink = yield* Effect.flip(
        remote["server.session"]["session.link"]({
          headers: {},
          payload: { spec: EdgeDirected.make({ from: [refA], to: [refB] }) },
        }),
      )

      assert.strictEqual(remoteLink._tag, "InvalidCaller")

      const remoteUnlink = yield* Effect.flip(
        remote["server.session"]["session.unlink"]({
          headers: {},
          payload: { spec: EdgeDirected.make({ from: [refA], to: [refB] }) },
        }),
      )

      assert.strictEqual(remoteUnlink._tag, "InvalidCaller")

      const singleUnlink = yield* Effect.flip(
        cli["server.session"]["session.unlink"]({
          headers: {},
          payload: { spec: EdgeMutual.make({ sessions: [refA] }) },
        }),
      )

      assert.strictEqual(singleUnlink._tag, "Forbidden")
      assert.notInclude(singleUnlink.message, "to link")

      const sessionStore = yield* SessionStore.Service
      const launcher = yield* Launcher.Service
      const rowA = (yield* sessionStore.getSession(SessionId.make(a.sessionId)))!
      const entryId = (yield* sessionStore.sessionParents([a.sessionId])).get(a.sessionId)!

      const promptBefore = yield* launcher.systemPromptOf(rowA)
      assert.include(promptBefore, `vibest send ${entryId.slice(0, 8)}`)

      yield* cli["server.session"]["session.unlink"]({
        headers: {},
        payload: {
          spec: EdgeDirected.make({ from: [refA], to: [{ environmentId, sessionId: SessionId.make(entryId) }] }),
        },
      })

      const refusedParent = yield* Effect.flip(
        fromA["server.session"]["session.send"]({
          headers: {},
          params: { sessionId: entryId },
          payload: { text: "to-unlinked-parent" },
        }),
      )

      assert.strictEqual(refusedParent._tag, "Forbidden")
      assert.notInclude(refusedParent.message, `you may send to ${entryId}`)

      const promptAfter = yield* launcher.systemPromptOf(rowA)
      assert.notInclude(promptAfter, `vibest send ${entryId.slice(0, 8)}`)
      assert.include(promptAfter, "You are not linked to it; leave your report in your last reply.")

      const remoteCreatorId = SessionId.make("ses_999999999999RemoteCreator0")
      const remoteSessionId = SessionId.make("ses_888888888888RemoteSession0")

      yield* sessionStore.insertSession(draftSession(remoteSessionId), opened.projectId, {
        cwd: repo,
        task: "remote task",
        origin: {
          environmentId: remoteId,
          projectId: Project.Id.make("prj_777777777777RemoteProject0"),
          sessionId: remoteCreatorId,
        },
      })

      const remoteRow = (yield* sessionStore.getSession(remoteSessionId))!
      const remotePrompt = yield* launcher.systemPromptOf(remoteRow)
      assert.include(remotePrompt, `vibest send --environment-id ${remoteId} ${remoteCreatorId}`)
      assert.notInclude(remotePrompt, "You are not linked to it; leave your report in your last reply.")

      yield* sessionStore.unlinkSessions([
        {
          from: { environmentId, sessionId: remoteSessionId },
          to: { environmentId: remoteId, sessionId: remoteCreatorId },
        },
      ])
      const remotePromptUnlinked = yield* launcher.systemPromptOf(remoteRow)
      assert.notInclude(remotePromptUnlinked, `vibest send --environment-id ${remoteId} ${remoteCreatorId}`)
      assert.include(remotePromptUnlinked, "You are not linked to it; leave your report in your last reply.")
    }),
  )
})
