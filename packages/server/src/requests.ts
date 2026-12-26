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
  Effect.withFiber((fiber) => {
    const counter = Context.get(fiber.context, current)

    if (counter !== undefined) {
      const routeContext = Context.getOrUndefined(fiber.context, HttpRouter.RouteContext)

      if (routeContext !== undefined) counter.route = routeContext.route.path
    }

    return effect
  }),
)

export const counted = HttpMiddleware.make((app) =>
  Effect.withFiber((fiber) => {
    const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
    const counter = { route: "(unmatched)" }

    return app.pipe(
      Effect.provideService(current, counter),
      Effect.onExit((exit) => {
        if (Exit.isSuccess(exit)) {
          answered.updateUnsafe(`${request.method} ${counter.route} ${exit.value.status}`, fiber.context)

          return Effect.void
        }

        return HttpServerError.causeResponse(exit.cause).pipe(
          Effect.flatMap(([response]) => {
            answered.updateUnsafe(`${request.method} ${counter.route} ${response.status}`, fiber.context)

            return Effect.void
          }),
        )
      }),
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
