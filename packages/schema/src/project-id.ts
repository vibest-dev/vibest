import { Schema } from "effect"

import { ProjectId } from "./id.ts"

export const Id = ProjectId.pipe(Schema.brand("Project.Id"))

export type Id = typeof Id.Type
