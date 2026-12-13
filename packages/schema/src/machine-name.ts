import { Schema } from "effect"

import { MachineNamePattern } from "./id-form.ts"

export const Name = Schema.String.check(Schema.isPattern(MachineNamePattern)).pipe(Schema.brand("Machine.Name"))

export type Name = typeof Name.Type
