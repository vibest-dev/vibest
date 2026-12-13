import { Effect } from "effect"

import { define, type Plugin, type PromisePlugin } from "../src/public/plugin.ts"

const effect = define({
  id: "effect",
  effect: (context) =>
    Effect.gen(function* () {
      yield* context.session.list()
    }),
})

const setup = define({
  id: "setup",
  setup: (context) => {
    void context.session.list()

    return () => undefined
  },
})

const hanging = define({
  id: "hang",
  setup: () => new Promise(() => {}),
})

const fine = define({
  id: "fine",
  setup: () => undefined,
})

type Must<T extends true> = T

type Accepts<T> = T extends Parameters<typeof define>[0] ? true : false

type HangReturn = ReturnType<(typeof hanging)["setup"]>

export type DefineChecks = [
  Must<"effect" extends keyof typeof effect ? true : false>,
  Must<"setup" extends keyof typeof setup ? true : false>,
  Must<"setup" extends keyof typeof hanging ? true : false>,
  Must<"setup" extends keyof typeof fine ? true : false>,
  Must<Accepts<Plugin>>,
  Must<Accepts<PromisePlugin>>,
  Must<Accepts<{ id: string; effect: Plugin["effect"]; setup: PromisePlugin["setup"] }> extends true ? false : true>,
  Must<Accepts<{ id: string }> extends true ? false : true>,
  Must<HangReturn extends Promise<unknown> ? (unknown extends Awaited<HangReturn> ? false : true) : true>,
]

// @ts-expect-error both effect and setup are refused
define({
  id: "both",
  effect: () => Effect.void,
  setup: () => undefined,
})

// @ts-expect-error neither effect nor setup is refused
define({ id: "neither" })
