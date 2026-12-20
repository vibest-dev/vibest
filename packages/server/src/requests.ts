import { VibestApi } from "@vibest/protocol/api"
import { Context, Effect, Exit, Metric } from "effect"
import { HttpMiddleware, HttpRouter, HttpServerError, HttpServerRequest } from "effect/http"
import { HttpApi, type HttpApiEndpoint } from "effect/http-api"

export * as Requests from "./requests.ts"

const answered = Metric.frequency("vibest_http_requests", {
  description: "Answered HTTP requests by method, route and status",
})

type Endpoint = Pick<HttpApiEndpoint.Top, "identifier" | "method" | "path">

const lookup = () => {
  const endpoints = new Map<string, Endpoint>()

  HttpApi.reflect(VibestApi, {
    onGroup: () => undefined,
    onEndpoint: ({ endpoint }) => endpoints.set(`${endpoint.method} ${endpoint.path}`, endpoint),
  })

  return Effect.map(HttpRouter.RouteContext, ({ route }) => endpoints.get(`${route.method} ${route.path}`))
}

export const endpoint = lookup()

const current = Context.Reference<{ route: string } | undefined>("@vibest/server/Requests/Current", {
  defaultValue: () => undefined,
})

export const matched = HttpRouter.middleware((effect) =>
  Effect.gen(function* () {
    const counter = yield* current

    if (counter !== undefined) counter.route = (yield* HttpRouter.RouteContext).route.path

    return yield* effect
  }),
)

const statusOf = <E>(exit: Exit.Exit<{ readonly status: number }, E>) =>
  Exit.isSuccess(exit)
    ? Effect.succeed(exit.value.status)
    : Effect.map(HttpServerError.causeResponse(exit.cause), ([response]) => response.status)

export const counted = HttpMiddleware.make((app) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
    const counter = { route: "(unmatched)" }

    return app.pipe(
      Effect.provideService(current, counter),
      Effect.onExit((exit) =>
        statusOf(exit).pipe(
          Effect.flatMap((status) => Metric.update(answered, `${request.method} ${counter.route} ${status}`)),
        ),
      ),
    )
  }),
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
