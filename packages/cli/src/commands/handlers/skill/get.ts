import { Console, Effect, Option } from "effect"

import { Runtime } from "../../../framework/runtime.ts"
import { readSkill } from "../../../skills.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.skill.commands.get, (o) =>
  readSkill(o.name, { full: o.full, ...(Option.isSome(o.ref) && { ref: o.ref.value }) }).pipe(
    Effect.flatMap((text) => Console.log(text.trimEnd())),
  ),
)
