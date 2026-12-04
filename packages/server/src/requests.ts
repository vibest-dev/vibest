import { Effect, Exit, Metric } from "effect"
import { HttpMiddleware, HttpServerError, HttpServerRequest } from "effect/http"

export * as Requests from "./requests.ts"

const answered = Metric.frequency("vibest_http_requests", {
  description: "Answered HTTP requests by method, route and status",
})

const ID_SEGMENT = /^(?:[a-z]+_[A-Za-z0-9]+|\d+)$/

const routeOf = (url: string) =>
  url
    .split(/[?#]/, 1)[0]!
    .split("/")
    .map((segment) => (ID_SEGMENT.test(segment) ? ":id" : segment))
    .join("/")

const statusOf = <E>(exit: Exit.Exit<{ readonly status: number }, E>) =>
  Exit.isSuccess(exit)
    ? Effect.succeed(exit.value.status)
    : Effect.map(HttpServerError.causeResponse(exit.cause), ([response]) => response.status)

export const counted = HttpMiddleware.make((app) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    app.pipe(
      Effect.onExit((exit) =>
        statusOf(exit).pipe(
          Effect.flatMap((status) => Metric.update(answered, `${request.method} ${routeOf(request.url)} ${status}`)),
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
