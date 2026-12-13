import { VibestApi } from "@vibest/protocol/api"
import { Effect, Exit, Metric, Schema } from "effect"
import { HttpMiddleware, HttpServerError, HttpServerRequest } from "effect/http"
import { HttpApi, type HttpApiEndpoint, type HttpApiGroup } from "effect/http-api"

export * as Requests from "./requests.ts"

const answered = Metric.frequency("vibest_http_requests", {
  description: "Answered HTTP requests by method, route and status",
})

const UNMATCHED = "(unmatched)"

type ResponseServices<E> =
  | HttpApiEndpoint.Success<E>["DecodingServices" | "EncodingServices"]
  | HttpApiEndpoint.ErrorServicesDecode<E>
  | HttpApiEndpoint.ErrorServicesEncode<E>

type Template<R> = Pick<HttpApiEndpoint.Top, "identifier" | "method" | "path" | "params" | "query"> & {
  readonly pattern: RegExp
  readonly responses: ReadonlyMap<number, Schema.Codec<unknown, unknown, R, R>>
}

function routes<Id extends string, G extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, G>,
): ReadonlyArray<Template<ResponseServices<HttpApiGroup.Endpoints<G>>>>
function routes<Id extends string, G extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, G>,
): ReadonlyArray<Template<unknown>> {
  const all: Array<Template<unknown>> = []

  HttpApi.reflect(api, {
    onGroup: () => undefined,
    onEndpoint: ({ endpoint, successes, errors }) => {
      const { identifier, method, path, params, query } = endpoint
      const responses = new Map<number, Schema.Top>()

      for (const [status, schemas] of [...successes, ...errors])
        responses.set(status, schemas.length === 1 ? schemas[0] : Schema.Union(schemas))

      all.push({
        identifier,
        method,
        path,
        params,
        query,
        responses,
        pattern: new RegExp(`^${path.replace(/:[^/]+/g, "[^/]+")}$`),
      })
    },
  })

  return all.sort((a, b) => a.path.split(":").length - b.path.split(":").length)
}

const templates: ReadonlyArray<Template<never>> = routes(VibestApi)

export const endpointOf = (method: string, url: string) => {
  const path = url.split(/[?#]/, 1)[0]!

  return templates.find((t) => t.method === method && t.pattern.test(path))
}

const routeOf = (method: string, url: string) => endpointOf(method, url)?.path ?? UNMATCHED

const statusOf = <E>(exit: Exit.Exit<{ readonly status: number }, E>) =>
  Exit.isSuccess(exit)
    ? Effect.succeed(exit.value.status)
    : Effect.map(HttpServerError.causeResponse(exit.cause), ([response]) => response.status)

export const counted = HttpMiddleware.make((app) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    app.pipe(
      Effect.onExit((exit) =>
        statusOf(exit).pipe(
          Effect.flatMap((status) =>
            Metric.update(answered, `${request.method} ${routeOf(request.method, request.url)} ${status}`),
          ),
        ),
      ),
    ),
  ),
)

export const list = Metric.value(answered).pipe(
  Effect.map((state) =>
    [...state.occurrences]
      .map(([key, count]) => {
        const [method = "", route = "", status = "0"] = key.split(" ")

        return { method, route, status: Number(status), count }
      })
      .toSorted((a, b) => b.count - a.count),
  ),
)
