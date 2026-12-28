import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import type { HarnessUpgradePlan } from "@vibest/schema/session"
import { Effect } from "effect"

export interface PlanInput {
  readonly located: string
  readonly real: string
  readonly selfUpdate: PluginHarness.SelfUpdate | undefined
  readonly home: string
  readonly path: string
  readonly exists: (file: string) => Effect.Effect<boolean>
}

type Run = Omit<Extract<HarnessUpgradePlan, { type: "run" }>, "type" | "path" | "directory">

const packageAfter = (real: string, marker: string) => {
  const at = real.indexOf(marker)

  if (at < 0) return undefined
  const [first, second] = real.slice(at + marker.length).split("/")

  if (!first) return undefined

  return first.startsWith("@") ? (second ? `${first}/${second}` : undefined) : first
}

const segmentAfter = (real: string, marker: string) => {
  const at = real.indexOf(marker)

  return at < 0 ? undefined : real.slice(at + marker.length).split("/")[0] || undefined
}

const programIn = (dir: string, name: string, exists: PlanInput["exists"]) =>
  Effect.map(exists(`${dir}/${name}`), (found) => (found ? `${dir}/${name}` : name))

const MOVED = new Map([["@mariozechner/pi-coding-agent", "@earendil-works/pi-coding-agent"]])

const latest = (installed: string) => `${MOVED.get(installed) ?? installed}@latest`

const TAKE_OVER_THE_COMMAND = "--force"
const REFUSE_WHAT_THIS_NODE_CANNOT_RUN = "--engine-strict"

const BUN_GLOBAL = "/install/global/node_modules/"
const NPM_GLOBAL = "/lib/node_modules/"

const packageManager = ({ real, path, exists }: PlanInput): Effect.Effect<Run | undefined> =>
  Effect.gen(function* () {
    const tool = segmentAfter(real, "/mise/installs/")

    if (tool !== undefined && tool !== "node") return { method: "mise", argv: ["mise", "upgrade", tool], env: [] }

    const bunPackage = packageAfter(real, BUN_GLOBAL)

    if (bunPackage !== undefined) {
      const home = real.slice(0, real.indexOf(BUN_GLOBAL))

      return {
        method: "bun",
        argv: [yield* programIn(`${home}/bin`, "bun", exists), "add", "-g", latest(bunPackage)],
        env: [{ name: "BUN_INSTALL", value: home }],
      }
    }

    if (real.includes("/pnpm/global/") || real.includes("/.pnpm/")) {
      const pnpmPackage = packageAfter(real.slice(real.lastIndexOf("/.pnpm/") + 1), "/node_modules/")
      const global = real.indexOf("/global/")
      const home = global < 0 ? undefined : real.slice(0, global)

      if (pnpmPackage !== undefined)
        return {
          method: "pnpm",
          argv: [
            home === undefined ? "pnpm" : yield* programIn(home, "pnpm", exists),
            "add",
            "-g",
            latest(pnpmPackage),
          ],
          env:
            home === undefined
              ? []
              : [
                  { name: "PNPM_HOME", value: home },
                  { name: "PATH", value: [home, path].filter(Boolean).join(":") },
                ],
        }
    }

    const npmPackage = packageAfter(real, NPM_GLOBAL)

    if (npmPackage !== undefined) {
      const prefix = real.slice(0, real.indexOf(NPM_GLOBAL))

      return {
        method: "npm",
        argv: [
          yield* programIn(`${prefix}/bin`, "npm", exists),
          "install",
          "-g",
          "--prefix",
          prefix,
          MOVED.has(npmPackage) ? TAKE_OVER_THE_COMMAND : REFUSE_WHAT_THIS_NODE_CANNOT_RUN,
          latest(npmPackage),
        ],
        env: [],
      }
    }

    const formula = segmentAfter(real, "/Cellar/")

    if (formula !== undefined) return { method: "brew", argv: ["brew", "upgrade", formula], env: [] }

    const cask = segmentAfter(real, "/Caskroom/")

    if (cask !== undefined) return { method: "brew", argv: ["brew", "upgrade", "--cask", cask], env: [] }

    return undefined
  })

export const upgradePlan = Effect.fn("HarnessUpgrade.plan")(function* (input: PlanInput) {
  const { located, real, selfUpdate, home } = input
  const managed = yield* packageManager(input)
  const own = selfUpdate === undefined ? undefined : [located, ...selfUpdate.args]

  const run: Run | undefined =
    managed ??
    (own !== undefined && selfUpdate!.paths.some((fragment) => real.includes(fragment))
      ? { method: "self", argv: own, env: [] }
      : undefined)

  const plan: HarnessUpgradePlan =
    run === undefined
      ? {
          type: "unknown",
          path: real,
          fix: own === undefined ? `Update ${real} with the tool that installed it` : own.join(" "),
        }
      : { type: "run", ...run, path: real, directory: home }

  return plan
})
