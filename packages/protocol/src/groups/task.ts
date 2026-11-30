import { NotInRepository } from "@vibest/schema/session"
import { Task } from "@vibest/schema/task"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const refParam = { ref: Schema.String }

export const TaskGroup = HttpApiGroup.make("server.task")
  .add(
    HttpApiEndpoint.post("task.create", "/api/task", {
      payload: Task.CreateInput,
      success: Task.Info,
      error: [Forbidden, NotInRepository, Task.InvalidTask],
    }).annotateMerge(OpenApi.annotations({ identifier: "task.create", summary: "Create a task in the project" })),
  )
  .add(
    HttpApiEndpoint.patch("task.update", "/api/task/:ref", {
      params: refParam,
      payload: Task.UpdateInput,
      success: Task.Info,
      error: [Forbidden, NotInRepository, Task.NoSuchTask, Task.AmbiguousTask, Task.InvalidTask],
    }).annotateMerge(OpenApi.annotations({ identifier: "task.update", summary: "Update a task" })),
  )
  .add(
    HttpApiEndpoint.get("task.list", "/api/task", {
      query: { status: Schema.optional(Task.Status) },
      success: Schema.Array(Task.Info),
      error: [Forbidden, NotInRepository],
    }).annotateMerge(OpenApi.annotations({ identifier: "task.list", summary: "List the project's tasks" })),
  )
  .add(
    HttpApiEndpoint.get("task.get", "/api/task/:ref", {
      params: refParam,
      success: Task.Info,
      error: [Forbidden, NotInRepository, Task.NoSuchTask, Task.AmbiguousTask, Task.InvalidTask],
    }).annotateMerge(OpenApi.annotations({ identifier: "task.get", summary: "Get one task" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "task" }))
