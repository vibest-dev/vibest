import { VibestApi } from "@vibest/protocol/api"
import { Effect, Exit, Metric } from "effect"
import { HttpMiddleware, HttpServerError, HttpServerRequest } from "effect/http"

export * as Requests from "./requests.ts"

const answered = Metric.frequency("vibest_http_requests", {
  description: "Answered HTTP requests by method, route and status",
})

const UNMATCHED = "(unmatched)"

const templates = Object.values(VibestApi.groups)
  .flatMap((group) =>
    Object.values(group.endpoints).map((endpoint) => ({
      identifier: endpoint.identifier,
      method: endpoint.method,
      path: endpoint.path,
      params: endpoint.params,
      query: endpoint.query,
      success: endpoint.success,
      error: endpoint.error,
      pattern: new RegExp(`^${endpoint.path.replace(/:[^/]+/g, "[^/]+")}$`),
    })),
  )
  .toSorted((a, b) => a.path.split(":").length - b.path.split(":").length)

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
