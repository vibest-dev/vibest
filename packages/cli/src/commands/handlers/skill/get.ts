import { Console, Effect } from "effect"

import { Runtime } from "../../../framework/runtime.ts"
import { readSkill } from "../../../skills.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.skill.commands.get, (o) =>
  readSkill(o.name).pipe(Effect.flatMap((text) => Console.log(text.trimEnd()))),
)
