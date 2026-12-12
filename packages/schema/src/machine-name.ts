import { Schema } from "effect"

import { MachineName } from "./id.ts"

export const Name = MachineName.pipe(Schema.brand("Machine.Name"))

export type Name = typeof Name.Type
