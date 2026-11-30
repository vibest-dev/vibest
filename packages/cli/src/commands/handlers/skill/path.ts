import { Console, Effect, Option } from "effect"

import { Runtime } from "../../../framework/runtime.ts"
import { skillDirectory, skillsRoot } from "../../../skills.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.skill.commands.path, (o) =>
  Option.match(o.name, { onNone: () => skillsRoot, onSome: skillDirectory }).pipe(Effect.flatMap(Console.log)),
)
