import { assert, describe, it } from "@effect/vitest"
import { HttpConnector } from "@vibest/client/client"
import { App } from "@vibest/core/app"
import { AttentionStore } from "@vibest/core/attention/store"
import { Bus } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { PlatformNode } from "@vibest/core/effect/platform"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import { until, yieldToIo } from "@vibest/core/fakes/observe"
import { derivePushKeyPair, openPush } from "@vibest/core/fakes/push"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Hpke } from "@vibest/core/push/hpke"
import { PUSH_SEALED_LENGTH, PushSeal } from "@vibest/core/push/seal"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import type { Harness } from "@vibest/plugin/builtin"
import { Layout } from "@vibest/schema/layout"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Session } from "@vibest/schema/session"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { Guests } from "@vibest/server/environment/guests"
import { Iroh } from "@vibest/server/environment/iroh"
import { PUSH_RELAY_URL, PushNotifier } from "@vibest/server/push/notifier"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Effect, Fiber, Layer, Path, Predicate, Result } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64, Hex } from "effect/encoding"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"

const LEAD = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const HELPER = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
const OTHER = Session.Id.make("ses_cccccccccccc0000000000000C")

const KEY_A_IKM = "dac33b0e9db1b59dbbea58d59a14e7b5896e9bdf98fad6891e99d1686492b9ee"
const KEY_B_IKM = "2cd7c601cefb3d42a62b04b7a9041494c06c7843818e0ce28a8f704ae7ab20f9"

const fromHex = (hex: string) => {
  const decoded = Hex.decode(hex)

  if (Result.isFailure(decoded)) throw new Error(`bad hex: ${hex}`)

  return decoded.success
}

interface RelayCall {
  readonly method: string
  readonly url: string
  readonly token: string
  readonly sealed: string
}

type RelayAnswer = { readonly status: number; readonly body?: unknown } | { readonly networkError: string }

const graph = LayerNode.group([
  PushNotifier.node,
  Guests.node,
  AttentionStore.node,
  SessionRequests.node,
  RemoteStore.node,
  SessionStore.node,
  ProjectStore.node,
  InboxStore.node,
  PushSeal.node,
  Hpke.node,
  Bus.node,
])

const setup = (respond: (call: RelayCall, attempt: number) => RelayAnswer = () => ({ status: 204 })) => {
  const calls: Array<RelayCall> = []

  const fakeHttp = HttpClient.make((request) =>
    Effect.suspend(() => {
      const raw = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : "{}"
      const parsed = JSON.parse(raw) as { readonly token: string; readonly sealed: string }

      const call: RelayCall = {
        method: request.method,
        url: request.url,
        token: parsed.token,
        sealed: parsed.sealed,
      }

      calls.push(call)
      const answer = respond(call, calls.length)

      if ("networkError" in answer)
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause: new Error(answer.networkError) }),
          }),
        )

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
            status: answer.status,
            headers: answer.body === undefined ? {} : { "content-type": "application/json" },
          }),
        ),
      )
    }),
  )

  const layoutLayer = Layer.effect(Layout, Layout.make("/tmp/vibest-push-notifier-test")).pipe(
    Layer.provide(Path.layer),
  )

  const layer = Layer.fresh(
    LayerNode.compile(graph, {
      replacements: [
        PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, memorySqlOnly)),
        PlatformNode.secureRandom.replace(SecureRandom.layerWebCrypto),
        PlatformNode.httpClient.replace(Layer.succeed(HttpClient.HttpClient, fakeHttp)),
        PlatformNode.layout.replace(layoutLayer),
        VibestApiTools.httpConnectorNode.replace(Layer.succeed(HttpConnector.Service, () => fakeHttp)),
        Iroh.node.replace(Layer.succeed(Iroh.Service, { relays: Effect.succeed([]), endpoint: Effect.never })),
        App.node.replace(Layer.succeed(App.Service, { version: "0.0.12" })),
        Identity.node.replace(testIdentityLayer),
        Config.node.replace(Config.testLayer()),
        Harnesses.node.replace(harnessesLayer()),
      ],
    }),
  )

  const tick = TestClock.adjust(0)

  const advance = (duration: Parameters<typeof TestClock.adjust>[0]) =>
    tick.pipe(Effect.andThen(TestClock.adjust(duration)), Effect.andThen(tick), Effect.andThen(yieldToIo))

  const waitForCalls = (count: number) =>
    until(
      Effect.sync(() => calls.length),
      (seen) => seen >= count,
    ).pipe(Effect.andThen(tick))

  const registerPhone = (name: string, token: string, ikmHex: string) =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const keys = yield* derivePushKeyPair(fromHex(ikmHex))
      const publicKey = Base64.encode(keys.publicKey)
      const privateKey = Base64.encode(keys.privateKey)
      const deviceId = (yield* remote.addDevice({ publicKey: `iroh-${name}`, name }))!
      yield* remote.setDevicePush(deviceId, { type: "apns", token, publicKey })
      yield* tick

      return { deviceId, token, publicKey, privateKey }
    })

  const makePermission = (
    call: string,
    permission: Extract<Harness.HarnessAsks, { readonly type: "permission" }>["permission"],
  ): Harness.HarnessRequest => ({
    call,
    asks: {
      type: "permission",
      toolName: permission.action,
      subject: permission.title,
      permission,
      answer: (reply) => reply.decision,
    },
  })

  const makeForm = (
    call: string,
    form: Extract<Harness.HarnessAsks, { readonly type: "form" }>["form"],
  ): Harness.HarnessRequest => ({
    call,
    asks: {
      type: "form",
      form,
      answer: (answer) => answer,
      cancelled: () => "cancelled",
    },
  })

  const seedProjectAndSessions = Effect.gen(function* () {
    const projects = yield* ProjectStore.Service
    const sessions = yield* SessionStore.Service
    const project = yield* projects.createProject("/work/Shop", [{ path: "/work/Shop", url: undefined }])
    yield* sessions.insertSession(session(LEAD, { name: "Login page" }), project, { cwd: "/work/Shop" })
    yield* sessions.insertSession(session(HELPER, { name: "CSS audit" }), project, {
      cwd: "/work/Shop",
      parentSessionId: LEAD,
    })
    yield* tick

    return { project, sessions, projects }
  })

  return { calls, layer, tick, advance, waitForCalls, registerPhone, makePermission, makeForm, seedProjectAndSessions }
}

describe("PushNotifier", () => {
  it.effect("sends nothing when no phone has push registered", () => {
    const env = setup()

    return Effect.gen(function* () {
      const { project, sessions } = yield* env.seedProjectAndSessions
      const attention = yield* AttentionStore.Service
      const requests = yield* SessionRequests.Service
      const remote = yield* RemoteStore.Service

      yield* remote.addDevice({ publicKey: "iroh-unregistered", name: "Phone" })
      yield* attention.open(project, LEAD, { summary: "May I delete it?" }, { type: "user" })
      yield* sessions.setStatus(LEAD, "blocked")

      const asking = yield* Effect.forkChild(
        requests.report(
          HELPER,
          env.makePermission("c1", {
            action: "command",
            title: "git status",
            detail: "git status",
            facts: [],
            always: null,
          }),
        ),
      )

      yield* env.advance("5 minutes")
      assert.isEmpty(env.calls)

      yield* requests.report(HELPER, { call: "c1" })
      yield* Fiber.join(asking)
    }).pipe(Effect.provide(env.layer))
  })

  it.effect("waits one minute, seals the attention item for the phone, and stays quiet when answered in time", () => {
    const env = setup()

    return Effect.gen(function* () {
      const { project } = yield* env.seedProjectAndSessions
      const attention = yield* AttentionStore.Service
      const phone = yield* env.registerPhone("iPhone", "tok-iphone", KEY_A_IKM)

      const fast = yield* attention.open(project, LEAD, { summary: "Quick check" }, { type: "user" })
      yield* env.advance("30 seconds")
      yield* attention.resolve(project, { attentionId: fast.attentionId }, { type: "user" })
      yield* env.advance("2 minutes")
      assert.isEmpty(env.calls)

      const slow = yield* attention.open(
        project,
        LEAD,
        { summary: "Three places still use the old page. May I delete it?" },
        { type: "user" },
      )

      yield* env.advance("59 seconds")
      assert.isEmpty(env.calls)

      yield* env.advance("1 second")
      yield* env.waitForCalls(1)
      assert.lengthOf(env.calls, 1)

      const [sent] = env.calls
      assert.strictEqual(sent!.method, "POST")
      assert.strictEqual(sent!.url, PUSH_RELAY_URL)
      assert.strictEqual(sent!.token, phone.token)
      assert.strictEqual(sent!.sealed.length, PUSH_SEALED_LENGTH)

      const payload = yield* openPush(sent!.sealed, phone.privateKey)
      assert.deepStrictEqual(payload, {
        title: "Login page",
        subtitle: "Shop",
        body: "Three places still use the old page. May I delete it?",
        environmentId: testIdentity.id,
        projectId: project,
        attentionId: slow.attentionId,
      })

      const bus = yield* Bus.Service
      yield* bus.publish(ProjectEvent.AttentionUpdated, {
        projectId: project,
        attentionId: slow.attentionId,
        summary: "Updated wording",
        actor: { type: "vibest" },
      })
      yield* env.advance("5 minutes")
      assert.lengthOf(env.calls, 1)
    }).pipe(Effect.provide(env.layer))
  })

  it.effect(
    "rings for permissions (including helpers), forms, and terminal-only waits, but not finished, failed, or messages",
    () => {
      const env = setup()

      return Effect.gen(function* () {
        const { project, sessions } = yield* env.seedProjectAndSessions
        const requests = yield* SessionRequests.Service
        const inbox = yield* InboxStore.Service
        const phone = yield* env.registerPhone("iPhone", "tok-iphone", KEY_A_IKM)

        const exec1 = yield* sessions.startExecution(LEAD, yield* Clock.currentTimeMillis)
        yield* sessions.closeExecution(LEAD, exec1.execution, "completed")
        const exec2 = yield* sessions.startExecution(LEAD, yield* Clock.currentTimeMillis)
        yield* sessions.closeExecution(LEAD, exec2.execution, "failed", { failure: { message: "boom" } })
        yield* sessions.setStatus(LEAD, "blocked")
        yield* sessions.insertSession(session(OTHER, { name: "Claude failure", harnessId: "claude" }), project, {
          cwd: "/work/Shop",
        })
        const exec3 = yield* sessions.startExecution(OTHER, yield* Clock.currentTimeMillis)
        yield* sessions.closeExecution(OTHER, exec3.execution, "failed", { failure: { message: "rate limited" } })
        yield* sessions.setStatus(OTHER, "blocked")
        yield* inbox.sendOnce(LEAD, "hello there", { type: "user" })
        yield* env.advance("5 minutes")
        assert.isEmpty(env.calls)

        const permFiber = yield* Effect.forkChild(
          requests.report(
            HELPER,
            env.makePermission("perm-1", {
              action: "edit",
              title: "/work/Shop/README.md",
              detail: "--- a\n+++ b\n",
              facts: [],
              always: null,
            }),
          ),
        )

        yield* env.tick
        yield* sessions.setStatus(HELPER, "blocked")
        yield* env.advance("1 minute")
        yield* env.waitForCalls(1)
        assert.lengthOf(env.calls, 1)
        assert.deepStrictEqual(yield* openPush(env.calls[0]!.sealed, phone.privateKey), {
          title: "CSS audit",
          subtitle: "Shop",
          body: "Edit a file: README.md",
          environmentId: testIdentity.id,
          projectId: project,
          sessionId: HELPER,
        })
        yield* requests.report(HELPER, { call: "perm-1" })
        yield* sessions.setStatus(HELPER, "working")
        yield* Fiber.join(permFiber)

        const formFiber = yield* Effect.forkChild(
          requests.report(
            LEAD,
            env.makeForm("form-1", {
              title: "Plan",
              description: "# Add a toolbar\n\nSteps",
              metadata: { kind: "plan" },
              facts: [],
              fields: [],
            }),
          ),
        )

        yield* env.tick
        yield* env.advance("1 minute")
        yield* env.waitForCalls(2)
        assert.lengthOf(env.calls, 2)
        assert.deepStrictEqual(yield* openPush(env.calls[1]!.sealed, phone.privateKey), {
          title: "Login page",
          subtitle: "Shop",
          body: "Plan: Add a toolbar",
          environmentId: testIdentity.id,
          projectId: project,
          sessionId: LEAD,
        })
        yield* requests.report(LEAD, { call: "form-1" })
        yield* Fiber.join(formFiber)

        yield* sessions.setStatus(LEAD, "working")
        yield* sessions.startExecution(LEAD, yield* Clock.currentTimeMillis)
        yield* sessions.setStatus(LEAD, "blocked")
        yield* env.advance("1 minute")
        yield* env.waitForCalls(3)
        assert.lengthOf(env.calls, 3)
        assert.deepStrictEqual(yield* openPush(env.calls[2]!.sealed, phone.privateKey), {
          title: "Login page",
          subtitle: "Shop",
          body: "Waits for your answer",
          environmentId: testIdentity.id,
          projectId: project,
          sessionId: LEAD,
        })
      }).pipe(Effect.provide(env.layer))
    },
  )

  it.effect("batches two questions opened half a minute apart into one notification at the first minute", () => {
    const env = setup()

    return Effect.gen(function* () {
      const { project } = yield* env.seedProjectAndSessions
      const attention = yield* AttentionStore.Service
      const phone = yield* env.registerPhone("iPhone", "tok-pair", KEY_A_IKM)

      yield* attention.open(project, LEAD, { summary: "First question" }, { type: "user" })
      yield* env.advance("30 seconds")
      assert.isEmpty(env.calls)

      yield* attention.open(project, HELPER, { summary: "Second question" }, { type: "user" })
      yield* env.advance("29 seconds")
      assert.isEmpty(env.calls)

      yield* env.advance("1 second")
      yield* env.waitForCalls(1)
      assert.lengthOf(env.calls, 1)

      assert.deepStrictEqual(yield* openPush(env.calls[0]!.sealed, phone.privateKey), {
        title: "2 questions are waiting",
        subtitle: "Shop",
        body: "First question\nSecond question",
        environmentId: testIdentity.id,
      })

      yield* env.advance("5 minutes")
      assert.lengthOf(env.calls, 1)
    }).pipe(Effect.provide(env.layer))
  })

  it.effect("batches ten open questions into one notification and seals separately for each phone", () => {
    const env = setup()

    return Effect.gen(function* () {
      const { project, projects, sessions } = yield* env.seedProjectAndSessions
      const secondProject = yield* projects.createProject("/work/Billing", [{ path: "/work/Billing", url: undefined }])
      yield* sessions.insertSession(session(OTHER, { name: "Invoice" }), secondProject, { cwd: "/work/Billing" })
      const attention = yield* AttentionStore.Service

      const phoneA = yield* env.registerPhone("Phone A", "tok-a", KEY_A_IKM)
      const phoneB = yield* env.registerPhone("Phone B", "tok-b", KEY_B_IKM)

      for (let i = 1; i <= 9; i++)
        yield* attention.open(project, LEAD, { summary: `Question ${i}\nmore detail` }, { type: "user" })

      yield* attention.open(secondProject, OTHER, { summary: "Question 10" }, { type: "user" })

      yield* env.advance("1 minute")
      yield* env.waitForCalls(2)
      assert.lengthOf(env.calls, 2)

      const byToken = new Map(env.calls.map((call) => [call.token, call.sealed] as const))
      const sealedA = byToken.get(phoneA.token)!
      const sealedB = byToken.get(phoneB.token)!
      assert.notStrictEqual(sealedA, sealedB)

      const expected = {
        title: "10 questions are waiting",
        body: [
          "Question 1…",
          "Question 2…",
          "Question 3…",
          "Question 4…",
          "Question 5…",
          "Question 6…",
          "Question 7…",
          "Question 8…",
          "Question 9…",
          "Question 10",
        ].join("\n"),
        environmentId: testIdentity.id,
      }

      assert.deepStrictEqual(yield* openPush(sealedA, phoneA.privateKey), expected)
      assert.deepStrictEqual(yield* openPush(sealedB, phoneB.privateKey), expected)

      yield* env.advance("5 minutes")
      assert.lengthOf(env.calls, 2)
    }).pipe(Effect.provide(env.layer))
  })

  it.effect(
    "tries three times within seconds on transient failures and then gives up while keeping the item open",
    () => {
      const env = setup((_call, attempt) => (attempt <= 2 ? { status: 503 } : { status: 204 }))

      return Effect.gen(function* () {
        const { project } = yield* env.seedProjectAndSessions
        const attention = yield* AttentionStore.Service
        yield* env.registerPhone("iPhone", "tok-retry", KEY_A_IKM)

        const item = yield* attention.open(project, LEAD, { summary: "Retry succeeds on third try" }, { type: "user" })
        yield* env.advance("1 minute")
        yield* env.waitForCalls(1)
        assert.lengthOf(env.calls, 1)
        yield* env.advance("1 second")
        yield* env.waitForCalls(2)
        assert.lengthOf(env.calls, 2)
        yield* env.advance("2 seconds")
        yield* env.waitForCalls(3)
        assert.lengthOf(env.calls, 3)

        const failing = setup(() => ({ networkError: "ECONNREFUSED" }))

        yield* Effect.gen(function* () {
          const { project: p2 } = yield* failing.seedProjectAndSessions
          const att2 = yield* AttentionStore.Service
          yield* failing.registerPhone("iPhone", "tok-fail", KEY_A_IKM)

          const open = yield* att2.open(p2, LEAD, { summary: "Relay down" }, { type: "user" })
          yield* failing.advance("1 minute")
          yield* failing.waitForCalls(1)
          assert.lengthOf(failing.calls, 1)
          yield* failing.advance("1 second")
          yield* failing.waitForCalls(2)
          assert.lengthOf(failing.calls, 2)
          yield* failing.advance("2 seconds")
          yield* failing.waitForCalls(3)
          assert.lengthOf(failing.calls, 3)
          yield* failing.advance("10 minutes")
          assert.lengthOf(failing.calls, 3)
          assert.isNull((yield* att2.get(p2, open.attentionId)).resolvedAt)
        }).pipe(Effect.provide(failing.layer))

        assert.isNull((yield* attention.get(project, item.attentionId)).resolvedAt)
      }).pipe(Effect.provide(env.layer))
    },
  )

  it.effect("removes a dead phone on 410 while keeping a good phone registered and ringing", () => {
    const env = setup((call) =>
      call.token === "tok-gone" ? { status: 410, body: { error: "gone" } } : { status: 204 },
    )

    return Effect.gen(function* () {
      const { project } = yield* env.seedProjectAndSessions
      const attention = yield* AttentionStore.Service
      const remote = yield* RemoteStore.Service

      const deadPhone = yield* env.registerPhone("Dead phone", "tok-gone", KEY_A_IKM)
      const goodPhone = yield* env.registerPhone("Good phone", "tok-good", KEY_B_IKM)

      const first = yield* attention.open(project, LEAD, { summary: "First" }, { type: "user" })
      yield* env.advance("1 minute")
      yield* env.waitForCalls(2)
      assert.lengthOf(env.calls, 2)

      const devices = yield* until(remote.devices, (rows) =>
        rows.some((row) => row.id === deadPhone.deviceId && row.pushToken === null && row.pushPublicKey === null),
      )

      assert.deepStrictEqual(
        devices.map(({ id, pushToken, pushPublicKey }) => ({ id, pushToken, pushPublicKey })),
        [
          { id: deadPhone.deviceId, pushToken: null, pushPublicKey: null },
          { id: goodPhone.deviceId, pushToken: goodPhone.token, pushPublicKey: goodPhone.publicKey },
        ],
      )

      const goodFirst = env.calls.find((call) => call.token === goodPhone.token)!
      assert.strictEqual((yield* openPush(goodFirst.sealed, goodPhone.privateKey)).attentionId, first.attentionId)

      const second = yield* attention.open(project, LEAD, { summary: "Second" }, { type: "user" })
      yield* env.advance("1 minute")
      yield* env.waitForCalls(3)
      assert.lengthOf(env.calls, 3)
      assert.strictEqual(env.calls[2]!.token, goodPhone.token)
      assert.strictEqual((yield* openPush(env.calls[2]!.sealed, goodPhone.privateKey)).attentionId, second.attentionId)
    }).pipe(Effect.provide(env.layer))
  })

  it.effect("evicts a phone that has been idle for 30 days and sends nothing to it", () => {
    const env = setup()

    return Effect.gen(function* () {
      const { project } = yield* env.seedProjectAndSessions
      const attention = yield* AttentionStore.Service
      const remote = yield* RemoteStore.Service

      yield* env.registerPhone("Idle phone", "tok-idle", KEY_A_IKM)
      yield* env.advance(Guests.DEVICE_IDLE)

      yield* attention.open(project, LEAD, { summary: "After 30 idle days" }, { type: "user" })
      yield* env.advance("5 minutes")

      assert.isEmpty(env.calls)
      assert.isEmpty(yield* remote.devices)
    }).pipe(Effect.provide(env.layer))
  })
})
