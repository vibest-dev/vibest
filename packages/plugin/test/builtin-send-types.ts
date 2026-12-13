import type { Session as InternalSession } from "@vibest/schema/session"

import type { Context } from "../src/builtin/plugin.ts"
import type { SendInput } from "../src/domain.ts"

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? (<T>() => T extends B ? 1 : 2) extends <T>() => T extends A ? 1 : 2
      ? true
      : false
    : false

type Must<T extends true> = T

type SendArg = Parameters<Context["session"]["send"]>[1]

type Listed = ReturnType<Context["session"]["list"]> extends import("effect").Effect.Effect<infer A> ? A : never

declare const send: Context["session"]["send"]

send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi" })

send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi", requestId: "req_1" })

// @ts-expect-error delivery is not on the public send projection
send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi", delivery: "steer" })

// @ts-expect-error actor is not on the public send projection
send("ses_0123456789abABCDEFGHIJKLMN", { text: "hi", actor: { type: "session", sessionId: "ses_x" } })

export type BuiltinSendChecks = [
  Must<Equal<SendArg, SendInput>>,
  Must<Equal<SendArg, { readonly text: string; readonly requestId?: string }>>,
  Must<"delivery" extends keyof SendArg ? false : true>,
  Must<"actor" extends keyof SendArg ? false : true>,
  Must<"delivery" extends keyof InternalSession.SendInput ? true : false>,
  Must<"actor" extends keyof InternalSession.SendInput ? true : false>,
  Must<Equal<Listed, ReadonlyArray<InternalSession.Info>>>,
]
