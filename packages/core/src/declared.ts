import type { Declared } from "@vibest/schema/event"

export * as Declarations from "./declared.ts"

export interface Named {
  readonly name: string
  readonly session?: string | undefined
}

export const declared = (harness: Named | undefined, app: Named | undefined): Declared | undefined =>
  harness === undefined && app === undefined
    ? undefined
    : {
        ...(harness !== undefined && { harness: harness.name }),
        ...(harness?.session && { harnessSessionId: harness.session }),
        ...(app !== undefined && { app: app.name }),
        ...(app?.session && { appSessionId: app.session }),
      }
