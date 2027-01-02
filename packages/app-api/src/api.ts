import { AgentGroup } from "@vibest/protocol/groups/agent"
import { AttentionGroup } from "@vibest/protocol/groups/attention"
import { AutomationGroup } from "@vibest/protocol/groups/automation"
import { CommandGroup } from "@vibest/protocol/groups/command"
import { DeviceGroup } from "@vibest/protocol/groups/device"
import { EnvironmentGroup } from "@vibest/protocol/groups/environment"
import { EventReaderGroup, knownEvents } from "@vibest/protocol/groups/event"
import { FsGroup } from "@vibest/protocol/groups/fs"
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
import type { Command } from "@vibest/schema/command"
import type { Device } from "@vibest/schema/device"
import { EnvironmentIncompatible } from "@vibest/schema/environment"
import { Id as EnvironmentId } from "@vibest/schema/environment-id"
import { EndpointNotFound } from "@vibest/schema/error"
import { EventStream } from "@vibest/schema/event-stream"
import type { Form } from "@vibest/schema/form"
import { ENVIRONMENT_ID_HEADER, PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Issue } from "@vibest/schema/issue"
import type { Permission } from "@vibest/schema/permission"
import { type AgentEntry, type Delivery, type HarnessModel, Session } from "@vibest/schema/session"
import { Ref } from "@vibest/schema/session-id"
import type { SessionModel } from "@vibest/schema/session-model"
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

import { DeviceAddUnsupported, isEndpointNotFound } from "./connection-problem.ts"

export const WebApi = HttpApi.make("server")
  .add(ProjectGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(SessionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AgentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(HarnessGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(IssueGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AttentionGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(AutomationGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(DeviceGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EnvironmentGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(UsageGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(VcsGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(CommandGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(FsGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .add(EventReaderGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .middleware(SchemaErrorMiddleware)
  .add(ServerGroup)

const makeClient = HttpApiClient.make(WebApi)

export type Client = Effect.Success<typeof makeClient>

export class VibestClient extends Context.Service<VibestClient, Client>()("@vibest/app-api/VibestClient") {}

export interface Heard {
  readonly sessionId: string
  readonly environmentId: string
  readonly everything?: boolean
}

export class LiveEvents extends Context.Service<
  LiveEvents,
  { readonly subscribe: (session?: Heard) => Stream.Stream<EventStream.Item, unknown> }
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

  return remote.token ? HttpClientRequest.bearerToken(located, remote.token) : located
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

const queryOf = (session: Heard | undefined) => {
  if (session === undefined) return {}
  const sessionId = Session.Id.make(session.sessionId)

  return session.everything ? { sessionId } : { sessionId, types: [Session.Event.MessageUpdated.type] }
}

const UnknownCall = Schema.Union([EndpointNotFound, EnvironmentIncompatible])

const accepted = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.catch(HttpClientResponse.filterStatusOk(response), (refused) =>
    HttpClientResponse.schemaBodyJson(UnknownCall)(response).pipe(
      Effect.orElseSucceed(() => refused),
      Effect.flatMap(Effect.fail),
    ),
  )

export const liveEventsLayer = Layer.effect(
  LiveEvents,
  Effect.map(VibestClient, (client) => ({
    subscribe: (session?: Heard) =>
      client["server.event"]["event.subscribe"]({ query: queryOf(session), responseMode: "response-only" }).pipe(
        Effect.flatMap(accepted),
        Effect.timeout(CONNECT),
        Effect.map((response) => response.stream.pipe(Stream.timeout(SILENCE))),
        Stream.unwrap,
        Stream.decodeText,
        Stream.pipeThroughChannel(Sse.decodeDataSchema(EventStream.Unread)),
        Stream.map((event) => event.data),
        knownEvents,
      ),
  })),
)

const appLayer = (signedOut: SignedOut["Service"], remote: Remote, http: Layer.Layer<HttpClient.HttpClient>) => {
  const client = clientLayer.pipe(
    Layer.provide([http, Layer.succeed(SignedOut, signedOut), Layer.succeed(RemoteTarget, remote)]),
  )

  return Layer.merge(client, liveEventsLayer.pipe(Layer.provide(client)))
}

export const browserLayer = (signedOut: SignedOut["Service"]) => appLayer(signedOut, {}, FetchHttpClient.layer)

export const remoteLayer = (
  remote: { readonly url: string; readonly token: string },
  signedOut: SignedOut["Service"],
  http: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer,
) => appLayer(signedOut, remote, http)

const LIMIT = 500

const CURSOR_IS_GONE = 400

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

export type SentFiles = NonNullable<Session.SendInput["files"]>

export interface SendRequest extends SessionRequest {
  readonly text: string
  readonly files?: SentFiles
  readonly delivery: Delivery
  readonly requestId?: string
}

export type Model = Pick<SessionModel.InUse, "providerId" | "id">

export interface LaunchRequest {
  readonly projectId: string
  readonly environmentId: string
  readonly harness: string
  readonly agent?: string
  readonly model?: Model | null
  readonly title?: string
  readonly prompt?: string
  readonly files?: SentFiles
}

export interface InboxRequest extends SessionRequest {
  readonly inboxId: number
}

export interface SwitchModelRequest extends SessionRequest, SessionModel.SwitchInput {}

export interface ResendRequest extends SessionRequest {
  readonly messageId: string
  readonly text: string
}

export interface ModelsRequest {
  readonly harness: string
  readonly provider: string | null
  readonly environmentId: string
}

export interface PermissionReplyRequest extends SessionRequest {
  readonly requestId: string
  readonly reply: Permission.Reply
}

export interface FormReplyRequest extends SessionRequest {
  readonly formId: string
  readonly reply: Form.Reply
}

export interface PartRequest extends SessionRequest {
  readonly messageId: string
  readonly part: string
}

export interface FileRequest extends SessionRequest {
  readonly path: string
}

export interface AutomationRequest {
  readonly automationId: string
  readonly environmentId: string
}

export interface AddDeviceRequest {
  readonly environmentId: string
  readonly computerName: string
  readonly publicKey: string
  readonly name: string
}

export interface RemoveDeviceRequest {
  readonly environmentId: string
  readonly deviceId: string
}

export interface PushRegistrationRequest {
  readonly environmentId: string
  readonly deviceId: string
  readonly token: string
  readonly publicKey: string
}

export interface PushRemovalRequest {
  readonly environmentId: string
  readonly deviceId: string
}

export type IssueDetail = typeof Issue.Result.Encoded

export type SessionDetail = typeof Session.Result.Encoded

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
      read(
        Effect.flatMap(VibestClient, (client) =>
          everyPage((cursor) =>
            client["server.session"]["session.list"]({
              headers: {},
              query: { limit: LIMIT, stopped: true, archived: false, allProjects: true, cursor },
            }),
          ),
        ).pipe(on(target(environmentId))),
      ),
    roles: (environmentId: string): Promise<readonly AgentEntry[]> =>
      read(
        Effect.flatMap(VibestClient, (client) => client["server.agent"]["agent.list"]()).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    launch: ({ projectId, environmentId, model, ...given }: LaunchRequest): Promise<string> => {
      const launchIn = (runtime?: string) =>
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.launch"]({
            headers: {},
            payload: {
              ...given,
              focus: false,
              ...(runtime !== undefined && { runtime }),
              ...(model && { model: model.id }),
              ...(model && model.providerId !== null && { provider: model.providerId }),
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
    sendToSession: ({ sessionId, environmentId, files = [], ...said }: SendRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["session.send"]({
            params: { sessionId },
            headers: {},
            payload: { ...said, ...(files.length > 0 && { files }) },
          }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    inbox: ({ sessionId, environmentId }: SessionRequest): Promise<readonly InboxItem.Info[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.inbox.list"]({ params: { sessionId } }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    steer: ({ sessionId, environmentId, inboxId }: InboxRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.inbox.update"]({
            params: { sessionId, inboxId },
            payload: { delivery: "steer" },
          }),
        ).pipe(
          Effect.catchTag("InboxItemNotWaiting", () => Effect.void),
          on(target(environmentId)),
        ),
      ),
    takeBack: ({ sessionId, environmentId, inboxId }: InboxRequest): Promise<InboxItem.Cancelled | null> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.inbox.cancel"]({ params: { sessionId, inboxId } }),
        ).pipe(
          Effect.map(({ data }) => data),
          Effect.catchTag("InboxItemNotWaiting", () => Effect.succeed(null)),
          on(target(environmentId)),
        ),
      ),
    switchModel: ({ sessionId, environmentId, model }: SwitchModelRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.switchModel"]({ params: { sessionId }, payload: { model } }),
        ).pipe(on(target(environmentId))),
      ),
    resend: ({ sessionId, environmentId, messageId, text }: ResendRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.message.resend"]({
            params: { sessionId, messageId },
            payload: { text },
          }),
        ).pipe(on(target(environmentId))),
      ),
    contextUsage: ({ sessionId, environmentId }: SessionRequest): Promise<SessionModel.ContextUsage | null> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.contextUsage"]({ params: { sessionId } }),
        ).pipe(
          Effect.map(({ data }) => data),
          on(target(environmentId)),
        ),
      ),
    commands: ({ sessionId, environmentId }: SessionRequest): Promise<readonly Command.Info[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.command"]["experimental.command.list"]({ query: { sessionId } }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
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
    permissions: ({ sessionId, environmentId }: SessionRequest): Promise<readonly Permission.Info[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.permission.list"]({ params: { sessionId } }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    replyToPermission: ({ sessionId, environmentId, requestId, reply }: PermissionReplyRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.permission.reply"]({
            params: { sessionId, requestId },
            payload: reply,
          }),
        ).pipe(
          Effect.catchTag("PermissionNotFound", () => Effect.void),
          on(target(environmentId)),
        ),
      ),
    forms: ({ sessionId, environmentId }: SessionRequest): Promise<readonly Form.Info[]> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.form.list"]({ params: { sessionId } }),
        ).pipe(
          Effect.map((page) => page.data),
          on(target(environmentId)),
        ),
      ),
    replyToForm: ({ sessionId, environmentId, formId, reply }: FormReplyRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.form.reply"]({
            params: { sessionId, formId },
            payload: reply,
          }),
        ).pipe(
          Effect.catchTag("FormNotFound", () => Effect.void),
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
    addDevice: ({ environmentId, computerName, publicKey, name }: AddDeviceRequest): Promise<Device.Added> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.device"]["device.add"]({
            payload: { publicKey, name: name.slice(0, 80) },
          }),
        ).pipe(
          Effect.catchIf(isEndpointNotFound, () => Effect.fail(DeviceAddUnsupported.of(computerName))),
          on(target(environmentId)),
        ),
      ),
    removeDevice: ({ environmentId, deviceId }: RemoveDeviceRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.device"]["device.remove"]({
            params: { deviceId: EnvironmentId.make(deviceId) },
          }),
        ).pipe(
          Effect.catchTag("DeviceNotFound", () => Effect.void),
          Effect.asVoid,
          on(target(environmentId)),
        ),
      ),
    setPush: ({ environmentId, deviceId, token, publicKey }: PushRegistrationRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.device"]["device.push.set"]({
            params: { deviceId: EnvironmentId.make(deviceId) },
            payload: { type: "apns", token, publicKey },
          }),
        ).pipe(Effect.asVoid, on(target(environmentId))),
      ),
    removePush: ({ environmentId, deviceId }: PushRemovalRequest): Promise<void> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.device"]["device.push.remove"]({
            params: { deviceId: EnvironmentId.make(deviceId) },
          }),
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
    messages: (sessionId: string, environmentId: string, cursor?: string): Promise<Transcript.MessagePage | null> =>
      read(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.message.list"]({
            params: { sessionId },
            query: { cursor },
            responseMode: "response-only",
          }),
        ).pipe(
          Effect.flatMap((response) =>
            cursor !== undefined && response.status === CURSOR_IS_GONE
              ? Effect.succeed(null)
              : Effect.flatMap(accepted(response), HttpClientResponse.schemaBodyJson(Transcript.KnownPage)),
          ),
          on(target(environmentId)),
        ),
      ),
    part: ({ sessionId, environmentId, messageId, part }: PartRequest): Promise<Transcript.Part> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.session"]["experimental.session.message.get"]({
            params: { sessionId, messageId },
            query: { part },
          }),
        ).pipe(
          Effect.flatMap(({ data: { parts } }) =>
            parts[0] === undefined
              ? Effect.fail(new Error("the message came without its part"))
              : Effect.succeed(parts[0]),
          ),
          Effect.timeout(FILE_TIMEOUT),
          on(target(environmentId)),
        ),
      ),
    file: ({ sessionId, environmentId, path }: FileRequest): Promise<Uint8Array> =>
      run(
        Effect.flatMap(VibestClient, (client) =>
          client["server.fs"]["fs.read"]({ query: { "location[session]": sessionId, path } }),
        ).pipe(Effect.timeout(FILE_TIMEOUT), on(target(environmentId))),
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
    follow: (each: (item: EventStream.Item) => void, signal: AbortSignal, session?: Heard): Promise<void> =>
      runtime.runPromise(
        Effect.flatMap(LiveEvents, (live) =>
          Stream.runForEach(live.subscribe(session), (item) => Effect.sync(() => each(item))),
        ).pipe(on(session === undefined ? {} : target(session.environmentId))),
        { signal },
      ),
  }
}

export type Api = ReturnType<typeof promiseApi>
