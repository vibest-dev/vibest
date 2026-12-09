import type { SessionStore } from "@vibest/core/session/store"
import { address } from "@vibest/schema/id"
import { Effect } from "effect"

export * as Address from "./address.ts"

const QUOTED_ID = /"(ses_[0-9A-Za-z]{26})"/g

export const localizer = (sessionStore: SessionStore.Interface, machine: string) => (text: string) =>
  Effect.gen(function* () {
    const ids = [...new Set(Array.from(text.matchAll(QUOTED_ID), (found) => found[1]!))]

    if (ids.length === 0) return text
    const own = yield* sessionStore.sessionParents(ids)

    return text.replace(QUOTED_ID, (quoted, id: string) => (own.has(id) ? quoted : `"${address(machine, id)}"`))
  })

export const localized = <A>(sessionStore: SessionStore.Interface, machine: string, value: A) =>
  Effect.map(localizer(sessionStore, machine)(JSON.stringify(value)), (text): A => JSON.parse(text))
