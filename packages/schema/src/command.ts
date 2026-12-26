import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral } from "./event.ts"
import { Id as SessionId } from "./session-id.ts"
import { Delivery, PersonsFiles } from "./session.ts"

export * as Command from "./command.ts"

export const Info = Schema.Struct({
  name: Schema.String.annotate({ description: "Without the slash" }),
  description: Schema.String,
  terminal: Schema.Boolean.annotate({ description: "It works only in the harness's terminal" }),
}).annotate({ identifier: "SessionCommand" })

export type Info = typeof Info.Type

export const Input = Schema.Struct({
  name: Schema.String.annotate({ description: "A name of command.list, without the slash" }),
  text: Schema.String.annotate({ description: "What follows the name; empty when nothing does" }),
  files: PersonsFiles,
  delivery: Schema.optional(Delivery),
}).annotate({ identifier: "SessionCommandInput" })

export type Input = typeof Input.Type

export const Event = {
  Updated: ephemeral({ type: "command.updated", schema: { sessionId: SessionId } }),
}

export class CommandNotFound extends GuidedError<CommandNotFound>()(
  "CommandNotFound",
  { sessionId: Schema.String, command: Schema.String },
  404,
  (e) => ({
    message: `${e.sessionId} offers no command /${e.command}`,
    action: "List the session's commands again; nothing was sent.",
    actionBy: "user",
  }),
) {}

export class CommandNeedsTerminal extends GuidedError<CommandNeedsTerminal>()(
  "CommandNeedsTerminal",
  { sessionId: Schema.String, command: Schema.String },
  409,
  (e) => ({
    message: `/${e.command} works only in the terminal of ${e.sessionId}`,
    action: "Type it in the session's terminal; nothing was sent.",
    actionBy: "user",
  }),
) {}
