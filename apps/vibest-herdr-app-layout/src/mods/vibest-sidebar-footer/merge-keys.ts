interface KeyCommand {
  readonly command: string
  readonly args?: unknown
}

type Action = string | KeyCommand

export type Keys = Record<string, Record<string, Action>>

export interface MergedKeys {
  readonly keys: Keys
  readonly kept: readonly string[]
}

const isCommand = (action: Action): action is KeyCommand => typeof action !== "string"

const actionId = (action: Action): string => (isCommand(action) ? action.command : action)

const missingVibestMod = (action: Action, mods: ReadonlySet<string>): boolean => {
  const name = actionId(action).split(":")[0] ?? ""
  const dot = name.indexOf(".")
  const mod = name.slice(0, dot)
  const command = name.slice(dot + 1)

  return name.startsWith("vibest-") && dot > "vibest-".length && command !== "" && !mods.has(mod)
}

export const mergeKeys = (mine: Keys, shipped: Keys, mods: ReadonlySet<string>): MergedKeys => {
  const keys: Keys = {}
  const kept: string[] = []
  const sections = [...Object.keys(mine), ...Object.keys(shipped).filter((section) => mine[section] === undefined)]

  for (const section of sections) {
    const have = mine[section] ?? {}
    const give = shipped[section] ?? {}
    const into: Record<string, Action> = {}
    const names = [...Object.keys(have), ...Object.keys(give).filter((key) => have[key] === undefined)]

    for (const key of names) {
      const mineAction = have[key]
      const shippedAction = give[key]

      if (mineAction !== undefined && !missingVibestMod(mineAction, mods)) {
        into[key] = mineAction

        if (shippedAction !== undefined && JSON.stringify(mineAction) !== JSON.stringify(shippedAction)) {
          kept.push(`${section} ${key}`)
        }
      } else if (shippedAction !== undefined) into[key] = shippedAction
    }

    if (Object.keys(into).length > 0) keys[section] = into
  }

  return { keys, kept }
}
