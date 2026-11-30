import { Effect } from "effect"

import { json } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { listSkills } from "../../../skills.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.skill.commands.list, () => Effect.flatMap(listSkills, json))
