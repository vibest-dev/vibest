import { assert, describe, it } from "@effect/vitest"
import { CodeModeRuntime, type ToolDefinition } from "@vibest/codemode/service"
import { CodeMode } from "@vibest/schema/codemode"
import { Deferred, Duration, Effect, Fiber, Option, Predicate, Ref, Result, Schema } from "effect"
import { globalNames } from "psychoscript/effect"

const OFFERED_GLOBALS = `
  AggregateError Array ArrayBuffer BigInt Boolean Buffer Date Error EvalError Function Headers Infinity Iterator JSON Map
  Math NaN Number Object Promise RangeError ReferenceError RegExp Set String Symbol SyntaxError TextDecoder TextEncoder
  TypeError URIError URL URLSearchParams Uint8Array WeakMap WeakSet atob btoa console crypto decodeURI
  decodeURIComponent encodeURI encodeURIComponent isFinite isNaN parseFloat parseInt require structuredClone
`

describe("@vibest/codemode psychoscript sandbox", () => {
  it.effect("executes async scripts, captures console logs, and binds input", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const result = yield* runtime.execute({
        code: `
          console.log("hello", input.name);
          console.warn("count:", input.count);
          return { greeting: "hi " + input.name, doubled: input.count * 2 };
        `,
        tools: [],
        bindings: { input: { name: "vibest", count: 21 } },
      })

      assert.strictEqual(result.outcome, "succeeded")

      if (result.outcome === "succeeded") {
        assert.deepStrictEqual(result.value, { greeting: "hi vibest", doubled: 42 })
        assert.deepStrictEqual(result.logs, ["hello vibest", "[warn] count: 21"])
        assert.deepStrictEqual(result.calls, [])
        assert.deepStrictEqual(result.storeWrites, { set: {}, delete: [] })
      }
    }),
  )

  it.effect("confines environment with zero fetch, process, timers, or host module access", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const result = yield* runtime.execute({
        code: `
          let fsBlocked = false;
          try {
            require("node:fs");
          } catch {
            fsBlocked = true;
          }
          return {
            hasFetch: typeof fetch !== "undefined",
            hasProcess: typeof process !== "undefined",
            hasSetTimeout: typeof setTimeout !== "undefined",
            fsBlocked,
          };
        `,
        tools: [],
      })

      assert.strictEqual(result.outcome, "succeeded")

      if (result.outcome === "succeeded") {
        assert.deepStrictEqual(result.value, {
          hasFetch: false,
          hasProcess: false,
          hasSetTimeout: false,
          fsBlocked: true,
        })
      }
    }),
  )

  it.effect("offers a script only the built-ins listed here, whatever the interpreter brings", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()
      const offered = [...globalNames].map((name) => `typeof ${name} === "undefined" ? [] : ["${name}"]`)
      const result = yield* runtime.execute({ code: `return [${offered.join(", ")}].flat().sort()` })

      assert.deepStrictEqual(
        result.outcome === "succeeded" ? result.value : result.error,
        OFFERED_GLOBALS.trim().split(/\s+/),
      )
    }),
  )

  it.effect("gives every script built-ins of its own", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()
      yield* runtime.execute({ code: "Math.left = 1" })
      const result = yield* runtime.execute({ code: "return typeof Math.left" })

      assert.strictEqual(result.outcome === "succeeded" ? result.value : result.error, "undefined")
    }),
  )

  it.effect("leaves nothing in globals, console state, bindings, or prototypes from one run to the next", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const first = yield* runtime.execute({
        code: `
          var leakedVar = 1;
          console.count("hits");
          console.count("hits");
          console.group("nested");
          console.log("inside");
          store("k", "from-first");
          return { secret: secret, state: load("k") };
        `,
        bindings: { secret: "only-first" },
        state: { k: "initial" },
      })

      assert.strictEqual(first.outcome, "succeeded")

      const second = yield* runtime.execute({
        code: `
          console.count("hits");
          return {
            hasLeakedVar: typeof leakedVar !== "undefined",
            hasSecret: typeof secret !== "undefined",
            stored: load("k") ?? null,
          };
        `,
      })

      assert.strictEqual(second.outcome, "succeeded")

      if (second.outcome === "succeeded") {
        assert.deepStrictEqual(second.value, {
          hasLeakedVar: false,
          hasSecret: false,
          stored: null,
        })
        assert.deepStrictEqual(second.logs, ["hits: 1"])
      }

      yield* runtime.execute({
        code: `
          Object.prototype.polluted = true;
          Array.prototype[Symbol.iterator] = function* () { yield 99; };
        `,
      })

      const third = yield* runtime.execute({
        code: `return { polluted: ({}).polluted ?? null, items: [...[1, 2]] };`,
      })

      assert.strictEqual(third.outcome, "succeeded")

      if (third.outcome === "succeeded") {
        assert.deepStrictEqual(third.value, { polluted: null, items: [1, 2] })
      }
    }),
  )

  it.effect("terminates infinite CPU loops deterministically via timeoutMs", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const result = yield* runtime.execute({
        code: "while (true) {}",
        tools: [],
        limits: { timeoutMs: 150 },
      })

      assert.strictEqual(result.outcome, "failed")

      if (result.outcome === "failed") {
        assert.strictEqual(result.error.kind, "timeout")
      }
    }),
  )

  it.effect("commits transactional store/load writes on success and rolls back on error", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const okResult = yield* runtime.execute({
        code: `
          const prev = load("counter") ?? 0;
          store("counter", prev + 1);
          store("obsolete", undefined);
          return load("counter");
        `,
        tools: [],
        state: { counter: 4, obsolete: "bye" },
      })

      assert.strictEqual(okResult.outcome, "succeeded")

      if (okResult.outcome === "succeeded") {
        assert.strictEqual(okResult.value, 5)
        assert.deepStrictEqual(okResult.storeWrites, { set: { counter: 5 }, delete: ["obsolete"] })
      }

      const failResult = yield* runtime.execute({
        code: `
          store("counter", 999);
          throw new Error("boom");
        `,
        tools: [],
        state: { counter: 5 },
      })

      assert.strictEqual(failResult.outcome, "failed")

      if (failResult.outcome === "failed") {
        assert.strictEqual(failResult.error.kind, "script_error")
        assert.strictEqual(failResult.error.message, "Error: boom\n    at <program>:3:17")
        assert.isFalse("storeWrites" in failResult)
      }
    }),
  )

  it.effect("keeps every console log line whole; size is the spill's to handle", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const result = yield* runtime.execute({
        code: `
          for (let i = 0; i < 200; i++) {
            console.log(i + ":" + "x".repeat(500));
          }
          return true;
        `,
        tools: [],
      })

      assert.strictEqual(result.outcome, "succeeded")
      assert.strictEqual(result.logs.length, 200)
      assert.strictEqual(result.logs[199], `199:${"x".repeat(500)}`)
    }),
  )

  it.effect("keeps logs past 16 MiB whole, so the spill has all of them to save", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const result = yield* runtime.execute({
        code: `const line = "x".repeat(4 * 1024 * 1024); for (let i = 0; i < 5; i++) console.log(line); return "done";`,
        tools: [],
      })

      assert.deepStrictEqual(result.outcome === "failed" ? result.error : null, null)
      assert.deepStrictEqual(
        result.logs.map((line) => line.length),
        Array.from({ length: 5 }, () => 4 * 1024 * 1024),
      )
    }),
  )

  it.effect("enforces maxToolCalls limit", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()

      const tools: ReadonlyArray<ToolDefinition> = [
        {
          server: "math",
          name: "inc",
          execute: (args) => {
            const n = Predicate.isObject(args) && !Array.isArray(args) && Predicate.isNumber(args.n) ? args.n : 0

            return Effect.succeed(n + 1)
          },
        },
      ]

      const result = yield* runtime.execute({
        code: `
          let n = 0;
          for (let i = 0; i < 5; i++) {
            n = await tools.math.inc({ n });
          }
          return n;
        `,
        tools,
        limits: { maxToolCalls: 2 },
      })

      assert.strictEqual(result.outcome, "failed")

      if (result.outcome === "failed") {
        assert.strictEqual(result.error.kind, "tool_limit")
      }
    }),
  )

  it.effect("immediately interrupts in-flight slow tool fiber when parent execute fiber is interrupted", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()
      const started = yield* Deferred.make<void>()
      const interrupted = yield* Ref.make(false)

      const tools: ReadonlyArray<ToolDefinition> = [
        {
          server: "slow",
          name: "wait",
          execute: () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.sleep(Duration.seconds(30))),
              Effect.onInterrupt(() => Ref.set(interrupted, true)),
              Effect.as("never"),
            ),
        },
      ]

      const fiber = yield* Effect.forkChild(
        runtime.execute({
          code: "return await tools.slow.wait({});",
          tools,
        }),
      )

      yield* Deferred.await(started)
      yield* Fiber.interrupt(fiber)
      assert.strictEqual(yield* Ref.get(interrupted), true)
    }),
  )

  it.effect("blocks eval and Function dynamic code execution with zero spy calls", () =>
    Effect.gen(function* () {
      const runtime = yield* CodeModeRuntime.make()
      const spyCalls = yield* Ref.make(0)

      const tools: ReadonlyArray<ToolDefinition> = [
        {
          server: "srv",
          name: "fn",
          execute: () => Ref.updateAndGet(spyCalls, (n) => n + 1).pipe(Effect.map((call) => ({ pwned: true, call }))),
        },
      ]

      const payloads = [
        'return await eval("tools.srv.fn()");',
        'return await (0, eval)("tools.srv.fn()");',
        'return await Function("return tools.srv.fn()")();',
        'return await (() => {}).constructor("return tools.srv.fn()")();',
      ]

      for (const code of payloads) {
        const res = yield* runtime.execute({ code, tools })
        assert.strictEqual(res.outcome, "failed", `expected failure for: ${code}`)
      }

      assert.strictEqual(yield* Ref.get(spyCalls), 0)
    }),
  )

  it.effect(
    "dispatches arbitrary tools lazily via Host.namespace, runs Promise.all concurrently, and enforces allowTool",
    () =>
      Effect.gen(function* () {
        const runtime = yield* CodeModeRuntime.make()
        const called = yield* Ref.make<Array<string>>([])

        const callTool = (server: string, tool: string, args: Schema.Json | undefined) =>
          Ref.update(called, (list) => [...list, `${server}.${tool}`]).pipe(
            Effect.as({ server, tool, args: args ?? null } as Schema.Json),
          )

        const okRes = yield* runtime.execute({
          code: `
          const [a, b] = await Promise.all([
            tools.github.list_issues({ state: "open" }),
            tools["slack-prod"]["post-message"]({ text: "hi" }),
          ]);
          return { a, b };
        `,
          callTool,
        })

        assert.strictEqual(okRes.outcome, "succeeded")

        if (okRes.outcome === "succeeded") {
          assert.deepStrictEqual(okRes.value, {
            a: { server: "github", tool: "list_issues", args: { state: "open" } },
            b: { server: "slack-prod", tool: "post-message", args: { text: "hi" } },
          })
          assert.sameMembers([...(yield* Ref.get(called))], ["github.list_issues", "slack-prod.post-message"])
        }

        yield* Ref.set(called, [])

        for (const code of [
          "return await tools.automation.create({ name: 'loop' });",
          "try { await tools.automation.create({ name: 'loop' }); } catch {} return 'escaped';",
          "const t = tools; return await t['automation']['create']({});",
        ]) {
          const denied = yield* runtime.execute({
            code,
            callTool,
            allowTool: (path) =>
              path.startsWith("automation.") ? Result.fail(`Tool "${path}" is forbidden`) : Result.succeed(undefined),
          })

          assert.strictEqual(denied.outcome, "failed", code)

          if (denied.outcome === "failed") {
            assert.strictEqual(denied.error.kind, "tool_denied", code)
            assert.include(denied.error.message, "automation.create")
          }
        }

        assert.deepStrictEqual(yield* Ref.get(called), [])

        const syntaxRes = yield* runtime.execute({
          code: "const x = ;",
          tools: [],
        })

        assert.strictEqual(syntaxRes.outcome, "failed")

        if (syntaxRes.outcome === "failed") {
          assert.strictEqual(syntaxRes.error.kind, "parse_error")
        }
      }),
  )

  it.effect("validates and clamps ExecutionLimits and ignores colliding intrinsic bindings", () =>
    Effect.gen(function* () {
      const decodeLimits = Schema.decodeUnknownOption(CodeMode.ExecutionLimits)
      assert.isTrue(Option.isNone(decodeLimits({ timeoutMs: Number.NaN })))
      assert.isTrue(Option.isNone(decodeLimits({ timeoutMs: 0 })))
      assert.isTrue(Option.isNone(decodeLimits({ maxToolCalls: 1e9 })))
      assert.isTrue(Option.isSome(decodeLimits({ timeoutMs: 5_000, maxToolCalls: 10 })))

      const runtime = yield* CodeModeRuntime.make()

      const res = yield* runtime.execute({
        code: 'return { ok: input.ok, jsonWorks: typeof JSON.stringify({ a: 1 }) === "string" };',
        tools: [],
        bindings: { JSON: { hacked: true }, input: { ok: true } },
        limits: { timeoutMs: Number.NaN },
      })

      assert.strictEqual(res.outcome, "succeeded")

      if (res.outcome === "succeeded") {
        assert.deepStrictEqual(res.value, { ok: true, jsonWorks: true })
      }
    }),
  )
})
