import { AgentGroup } from "@vibest/protocol/groups/agent"
import { AttentionGroup } from "@vibest/protocol/groups/attention"
import { AutomationGroup } from "@vibest/protocol/groups/automation"
import { EnvironmentGroup } from "@vibest/protocol/groups/environment"
import { EventReaderGroup, knownEvents } from "@vibest/protocol/groups/event"
import { HarnessGroup } from "@vibest/protocol/groups/harness"
import { IssueGroup } from "@vibest/protocol/groups/issue"
import { ProjectGroup } from "@vibest/protocol/groups/project"
import { ServerGroup } from "@vibest/protocol/groups/server"
import { SessionGroup } from "@vibest/protocol/groups/session"
import { UsageGroup } from "@vibest/protocol/groups/usage"
import { VcsGroup } from "@vibest/protocol/groups/vcs"
import { DefectMiddleware, RemoteCallsMiddleware, SchemaErrorMiddleware } from "@vibest/protocol/middleware"
import type { Attention } from "@vibest/schema/attention"
import type { Automation } from "@vibest/schema/automation"
import type { Chat } from "@vibest/schema/chat"
import { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import type { Issue } from "@vibest/schema/issue"
import type { Request } from "@vibest/schema/request"
import type { AgentEntry, Delivery, HarnessModel, Session } from "@vibest/schema/session"
import { Ref } from "@vibest/schema/session-id"
import type { Subscription } from "@vibest/schema/subscription"
import { Transcript } from "@vibest/schema/transcript"
import type { Vcs } from "@vibest/schema/vcs"
import { PROTOCOL } from "@vibest/schema/version"
import type { VibestAttention, VibestIssue, VibestIssueStatus } from "@vibest/state/project-focus"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import type { Lists } from "@vibest/state/watch-state"
import { Context, type Duration, Effect, Layer, ManagedRuntime, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { HttpApi, HttpApiClient } from "effect/http-api"

export const WebApi = HttpApi.make("server")
  .add(ProjectGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(SessionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AgentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(HarnessGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(IssueGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AttentionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AutomationGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EnvironmentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(UsageGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(VcsGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EventReaderGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .middleware(SchemaErrorMiddleware)
  .add(ServerGroup)

const makeClient = HttpApiClient.make(WebApi)

export type Client = Effect.Success<typeof makeClient>

export class VibestClient extends Context.Service<VibestClient, Client>()("@vibest/app-api/VibestClient") {}

export class LiveEvents extends Context.Service<
  LiveEvents,
  {
    readonly subscribe: Stream.Stream<EventStream.Item, unknown>
    readonly writing: (sessionId: string) => Stream.Stream<Transcript.Live, unknown>
  }
>()("@vibest/app-api/LiveEvents") {}

export class SignedOut extends Context.Service<SignedOut, { readonly expired: () => void }>()(
  "@vibest/app-api/SignedOut",
) {}

export interface Remote {
  readonly url?: string
  readonly token?: string
}

export const Target = Context.Reference<Readonly<Record<string, string>>>("@vibest/app-api/Target", {
  defaultValue: () => ({}),
})

export const RemoteTarget = Context.Reference<Remote>("@vibest/app-api/Remote", { defaultValue: () => ({}) })

const target = (environmentId: string, projectId?: string) => ({
  [ENVIRONMENT_ID_HEADER]: environmentId,
  ...(projectId !== undefined && { [PROJECT_HEADER]: projectId }),
})

const on =
  (headers: Readonly<Record<string, string>>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Target, headers)

const withRemote = (request: HttpClientRequest.HttpClientRequest, remote: Remote) => {
  const located = remote.url === undefined ? request : HttpClientRequest.prependUrl(request, remote.url)

  return remote.token === undefined ? located : HttpClientRequest.bearerToken(located, remote.token)
}

export const httpClient = (client: HttpClient.HttpClient, signedOut: SignedOut["Service"], remote: Remote = {}) =>
  client.pipe(
    HttpClient.mapRequestEffect((request) =>
      Effect.gen(function* () {
        const headers = yield* Target

        return HttpClientRequest.setHeaders(withRemote(request, remote), {
          ...headers,
          [PROTOCOL_HEADER]: String(PROTOCOL),
        })
      }),
    ),
    HttpClient.tap((response) => Effect.sync(() => (response.status === 401 ? signedOut.expired() : undefined))),
  )

export class ReadyHttp extends Context.Service<ReadyHttp, HttpClient.HttpClient>()("@vibest/app-api/ReadyHttp") {}

const readyHttpLayer = Layer.effect(
  ReadyHttp,
  Effect.gen(function* () {
    return httpClient(yield* HttpClient.HttpClient, yield* SignedOut, yield* RemoteTarget)
  }),
)

export const readyClientLayer = Layer.effect(
  VibestClient,
  Effect.flatMap(ReadyHttp, (http) => HttpApiClient.makeWith(WebApi, { httpClient: http })),
)

export const clientLayer = readyClientLayer.pipe(Layer.provideMerge(readyHttpLayer))

const CONNECT: Duration.Input = "10 seconds"

const SILENCE: Duration.Input = "40 seconds"

export const liveEventsLayer = Layer.effect(
  LiveEvents,
  Effect.map(VibestClient, (client) => ({
    subscribe: client["server.event"]["event.subscribe"]({ query: {}, responseMode: "response-only" }).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.timeout(CONNECT),
      Effect.map((response) => response.stream.pipe(Stream.timeout(SILENCE))),
      Stream.unwrap,
      Stream.decodeText,
      Stream.pipeThroughChannel(Sse.decodeDataSchema(EventStream.Unread)),
      Stream.map((event) => event.data),
      knownEvents,
    ),
    writing: (sessionId) =>
      Stream.unwrap(client["server.session"]["experimental.session.live"]({ params: { sessionId } })),
  })),
)

const fetchLayer = (signedOut: SignedOut["Service"], remote: Remote) => {
  const client = clientLayer.pipe(
    Layer.provide([FetchHttpClient.layer, Layer.succeed(SignedOut, signedOut), Layer.succeed(RemoteTarget, remote)]),
  )

  return Layer.merge(client, liveEventsLayer.pipe(Layer.provide(client)))
}

export const browserLayer = (signedOut: SignedOut["Service"]) => fetchLayer(signedOut, {})

export const remoteLayer = (
  remote: { readonly url: string; readonly token: string },
  signedOut: SignedOut["Service"],
) => fetchLayer(signedOut, remote)

const LIMIT = 500

const RUNTIME = "hc"

interface Page<T> {
  readonly data: readonly T[]
  readonly cursor: { readonly next?: string | undefined }
}

const everyPage = <T, E, R>(
  page: (cursor?: string) => Effect.Effect<Page<T>, E, R>,
  cursor?: string,
): Effect.Effect<readonly T[], E, R> =>
  Effect.flatMap(page(cursor), (current) =>
    current.cursor.next === undefined
      ? Effect.succeed(current.data)
      : Effect.map(everyPage(page, current.cursor.next), (rest) => [...current.data, ...rest]),
  )

export interface Inventory {
  readonly environmentId: string
  readonly data: readonly VibestEnvironment[]
}

export interface ResolveRequest {
  readonly attentionId: string
  readonly projectId: string
  readonly environmentId: string
  readonly message?: string
}

export interface PauseRequest {
  readonly automationId: string
  readonly environmentId: string
  readonly paused: boolean
}

export interface IssueStatusRequest {
  readonly issueId: string
  readonly projectId: string
  readonly environmentId: string
  readonly status: VibestIssueStatus
}

export interface IssueSessionRequest extends SessionRequest {
  readonly issueId: string
  readonly projectId: string
}

export interface SessionRequest {
  readonly sessionId: string
  readonly environmentId: string
}

export type Written = Session.TakenBack

export interface SendRequest extends SessionRequest {
  readonly text: string
  readonly files?: Written["files"]
  readonly delivery: Delivery
}

export interface LaunchRequest {
  readonly projectId: string
  readonly environmentId: string
  readonly harness: string
  readonly agent?: string
  readonly model?: Chat.Info["model"]
  readonly prompt?: string
}

export interface TakeBackRequest extends SessionRequest {
  readonly messageId: number
}

export interface ControlRequest extends SessionRequest {
  readonly control: Chat.Control
}

export interface ModelsRequest {
  readonly harness: string
  readonly provider: string | null
  readonly environmentId: string
}

export interface ReplyRequest extends SessionRequest {
  readonly requestId: string
  readonly answer: Request.Answer
}

export interface AutomationRequest {
  readonly automationId: string
  readonly environmentId: string
}

export type IssueDetail = typeof Issue.Result.Encoded

export type SessionDetail = typeof Session.Result.Encoded

export type TranscriptQuery = { readonly before: string } | { readonly after: string } | Record<string, never>

export type VibestAutomation = typeof Automation.Info.Encoded & { readonly environmentId: string }

export type AppServices = VibestClient | LiveEvents | ReadyHttp

export const READ_TIMEOUT: Duration.Input = "10 seconds"

const FILE_TIMEOUT: Duration.Input = "1 minute"

const refOf = Schema.decodeSync(Ref)

export const promiseApi = (
  runtime: ManagedRuntime.ManagedRuntime<AppServices, never>,
  readTimeout: Duration.Input = READ_TIMEOUT,
) => {
  const run = <A, E>(effect: Effect.Effect<A, E, VibestClient>) => runtime.runPromise(effect)
  const read = <A, E>(effect: Effect.Effect<A, E, VibestClient>) => run(Effect.timeout(effect, readTimeout))

  return {
    inventory: (): Promise<Inventory> =>
      read(Effect.flatMap(VibestClient, (client) => client["server.environment"]["environment.list"]())),
    lists: (environmentId: string, local: boolean): Promise<Lists> =>
      read(
        Effect.gen(function* () {
          const client = yield* VibestClient
          const query = { limit: LIMIT }

          const [projects, sessions, statuses, harnesses, ping] = yield* Effect.all(
            [
              everyPage((cursor) => client["server.project"]["project.list"]({ query: { ...query, cursor } })),
              everyPage((cursor) =>
                client["server.session"]["session.list"]({
                  headers: {},
                  query: { ...query, allProjects: true, cursor },
                }),
              ),
              client["server.session"]["session.status"]({ headers: {} }),
              client["server.harness"]["harness.list"](),
              local
                ? Effect.map(client["server.server"]["server.ping"](), (info) => info.kind ?? null)
                : Effect.succeed(undefined),
            ],
            { concurrency: local ? "unbounded" : 1 },
          )

          return {
            projects,
            sessions,
            statuses: Object.values(statuses),
            harnesses: harnesses.data,
            ...(ping !== undefined && { localKind: ping }),
          }
        }).pipe(on(target(environmentId))),
      ),
    attentionUi: ({ attentionId, projectId, environmentId }: VibestAttention): Promise<Attention.Messages> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.attention"]["experimental.attention.ui"]({ params: { attentionId }, headers: {} }),
        ).pipe(on(target(environmentId, projectId))),
      ),
    attention: (environmentId: string): Promise<readonly VibestAttention[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          everyPage((cursor) =>
            client["server.attention"]["attention.list"]({ headers: {}, query: { limit: LIMIT, cursor } }),
          ),
        ).pipe(
          Effect.map((items) => items.map((item) => ({ ...item, environmentId }))),
          on(target(environmentId)),
        ),
      ),
    issues: (projectId: string, environmentId: string): Promise<readonly VibestIssue[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          everyPage((cursor) => client["server.issue"]["issue.list"]({ headers: {}, query: { limit: LIMIT, cursor } })),
        ).pipe(on(target(environmentId, projectId))),
      ),
    automations: (environmentId: string): Promise<readonly VibestAutomation[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          everyPage((cursor) =>
            client["server.automation"]["automation.list"]({ headers: {}, query: { limit: LIMIT, cursor } }),
          ),
        ).pipe(
          Effect.map((items) => items.map((item) => ({ ...item, environmentId }))),
          on(target(environmentId)),
        ),
      ),
    usage: (environmentId: string): Promise<readonly Subscription[]> =>
      read(
        Effect.flatMap(VibestClient, (client) => client["server.usage"]["experimental.usage.list"]()).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    pauseAutomation: ({ automationId, environmentId, paused }: PauseRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          paused
            ? client["server.automation"]["automation.pause"]({ params: { automationId } })
            : client["server.automation"]["automation.resume"]({ params: { automationId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    issue: (issueId: string, projectId: string, environmentId: string): Promise<IssueDetail> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.issue"]["issue.get"]({ params: { issueId }, headers: {} }),
        ).pipe(on(target(environmentId, projectId))),
      ),
    setIssueStatus: ({ issueId, projectId, environmentId, status }: IssueStatusRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.issue"]["issue.update"]({ params: { issueId }, headers: {}, payload: { status } }),
        ).pipe(Effect.asVoid, on(target(environmentId, projectId))),
      ),
    linkSession: ({ issueId, projectId, environmentId, sessionId }: IssueSessionRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.issue"]["issue.update"]({
            params: { issueId },
            headers: {},
            payload: { addSessions: [refOf({ environmentId, sessionId })] },
          }),
        ).pipe(Effect.asVoid, on(target(environmentId, projectId))),
      ),
    session: (sessionId: string, environmentId: string): Promise<SessionDetail> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.get"]({ params: { sessionId } }),
        ).pipe(on(target(environmentId))),
      ),
    ended: (environmentId: string): Promise<readonly Session.Info[]> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          everyPage((cursor) =>
            client["server.session"]["session.list"]({
              headers: {},
              query: { limit: LIMIT, stopped: true, allProjects: true, cursor },
            }),
          ),
        ).pipe(
          Effect.map((all) => all.filter(({ state }) => state !== "archived")),
          Effect.timeout(FILE_TIMEOUT),
          on(target(environmentId)),
        ),
      ),
    roles: (environmentId: string): Promise<readonly AgentEntry[]> =>
      read(
        Effect.flatMap(VibestClient, (client) => client["server.agent"]["agent.list"]()).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    launch: ({ projectId, environmentId, harness, agent, model, prompt }: LaunchRequest): Promise<string> => {
      const launchIn = (runtime?: string) =>
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.launch"]({
            headers: {},
            payload: {
              harness,
              focus: false,
              ...(runtime !== undefined && { runtime }),
              ...(agent !== undefined && { agent }),
              ...(model && { model: model.model }),
              ...(model && model.provider !== null && { provider: model.provider }),
              ...(prompt !== undefined && { prompt }),
            },
          }),
        )

      return run(
        launchIn().pipe(
          Effect.catchTag("NoRuntime", () => launchIn(RUNTIME)),
          Effect.map(({ sessionId }) => sessionId),
          on(target(environmentId, projectId)),
        ),
      )
    },
    sendToSession: ({ sessionId, environmentId, text, files = [], delivery }: SendRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.send"]({
            params: { sessionId },
            headers: {},
            payload: { text, delivery, ...(files.length > 0 && { files }) },
          }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    takeBack: ({ sessionId, environmentId, messageId }: TakeBackRequest): Promise<Written> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.takeBack"]({ params: { sessionId, messageId } }),
        ).pipe(on(target(environmentId))),
      ),
    chat: ({ sessionId, environmentId }: SessionRequest): Promise<Chat.Info> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.chat"]({ params: { sessionId } }),
        ).pipe(on(target(environmentId))),
      ),
    control: ({ sessionId, environmentId, control }: ControlRequest): Promise<Chat.Asked> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.control"]({ params: { sessionId }, payload: control }),
        ).pipe(on(target(environmentId))),
      ),
    models: ({ harness, provider, environmentId }: ModelsRequest): Promise<readonly HarnessModel[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.harness"]["harness.models"]({
            params: { harness },
            query: provider === null ? {} : { provider },
          }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    stopSession: ({ sessionId, environmentId }: SessionRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.stop"]({ params: { sessionId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    interrupt: ({ sessionId, environmentId }: SessionRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.interrupt"]({ params: { sessionId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    screen: ({ sessionId, environmentId }: SessionRequest, lines: number): Promise<string> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.read"]({ params: { sessionId }, query: { lines } }),
        ).pipe(
          Effect.map(({ text }) => text),
          on(target(environmentId)),
        ),
      ),
    requests: ({ sessionId, environmentId }: SessionRequest): Promise<readonly Request.Info[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.requestList"]({ params: { sessionId } }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    replyTo: ({ sessionId, environmentId, requestId, answer }: ReplyRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.requestReply"]({
            params: { sessionId, requestId },
            payload: answer,
          }),
        ).pipe(
          Effect.catchTag("RequestNotOpen", () => Effect.void),
          Effect.asVoid,
          on(target(environmentId)),
        ),
      ),
    markSeen: ({ sessionId, environmentId }: SessionRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.markSeen"]({ params: { sessionId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    archiveSession: ({ sessionId, environmentId }: SessionRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.archive"]({ params: { sessionId }, payload: {} }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    runAutomation: ({ automationId, environmentId }: AutomationRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.automation"]["automation.runNow"]({ params: { automationId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    removeAutomation: ({ automationId, environmentId }: AutomationRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.automation"]["automation.remove"]({ params: { automationId } }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    resolveAttention: ({ attentionId, projectId, environmentId, message }: ResolveRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.attention"]["attention.resolve"]({
            headers: {},
            payload: message === undefined ? { attentionId } : { attentionId, message },
          }),
        ).pipe(Effect.asVoid, on(target(environmentId, projectId))),
      ),
    transcript: (sessionId: string, environmentId: string, query: TranscriptQuery = {}): Promise<Transcript.Page> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.transcript"]({
            params: { sessionId },
            query,
            responseMode: "response-only",
          }),
        ).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Transcript.KnownPage)),
          on(target(environmentId)),
        ),
      ),
    part: (sessionId: string, environmentId: string, ref: string): Promise<Transcript.Part> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.transcript"]({ params: { sessionId }, query: { part: ref } }),
        ).pipe(
          Effect.flatMap((answer) =>
            "part" in answer ? Effect.succeed(answer.part) : Effect.fail(new Error("expected a transcript part")),
          ),
          Effect.timeout(FILE_TIMEOUT),
          on(target(environmentId)),
        ),
      ),
    changes: ({ sessionId, environmentId }: SessionRequest): Promise<readonly Vcs.FileDiff[] | null> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.vcs"]["vcs.diff"]({ query: { "location[session]": sessionId, mode: "branch" } }),
        ).pipe(
          Effect.map(({ data }) => data),
          Effect.catchTags({
            NotInRepository: () => Effect.succeed(null),
            LocationNotFound: () => Effect.succeed(null),
          }),
          Effect.timeout(FILE_TIMEOUT),
          on(target(environmentId)),
        ),
      ),
    followWriting: (
      { sessionId, environmentId }: SessionRequest,
      each: (live: Transcript.Live) => void,
      signal: AbortSignal,
    ): Promise<void> =>
      runtime.runPromise(
        Effect.flatMap(LiveEvents, (live) =>
          Stream.runForEach(live.writing(sessionId), (now) => Effect.sync(() => each(now))),
        ).pipe(on(target(environmentId))),
        { signal },
      ),
    follow: (each: (item: EventStream.Item) => void, signal: AbortSignal): Promise<void> =>
      runtime.runPromise(
        Effect.flatMap(LiveEvents, (live) =>
          Stream.runForEach(live.subscribe, (item) => Effect.sync(() => each(item))),
        ),
        { signal },
      ),
  }
}

export type Api = ReturnType<typeof promiseApi>
