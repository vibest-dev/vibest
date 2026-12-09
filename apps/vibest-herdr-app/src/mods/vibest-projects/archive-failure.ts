import { LOCAL } from "../../shared/vibest-model.ts"

export const archiveFailure = (machine: string): string =>
  `Couldn't archive the project on ${machine === LOCAL ? "this machine" : machine}`
