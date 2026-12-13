import { Schema } from "effect"

import { generatedId } from "./id-form.ts"

export const Id = Schema.String.check(Schema.isPattern(generatedId("prj"))).pipe(Schema.brand("Project.Id"))

export type Id = typeof Id.Type
