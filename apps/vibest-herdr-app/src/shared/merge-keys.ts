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

export interface ActionIds {
  readonly mods: ReadonlySet<string>
  readonly commands: ReadonlySet<string>
}

const isCommand = (action: Action): action is KeyCommand => typeof action !== "string"

const actionId = (action: Action): string => (isCommand(action) ? action.command : action)

const provided = (action: Action, actions: ActionIds): boolean => {
  const id = actionId(action)
  const name = id.split(":")[0] ?? id

  if (actions.commands.has(name) || id === "terminal" || id.startsWith("send:")) return true

  const dot = name.indexOf(".")
  const mod = name.slice(0, dot)
  const command = name.slice(dot + 1)

  return dot > 0 && command !== "" && actions.mods.has(mod)
}

export const mergeKeys = (mine: Keys, shipped: Keys, actions: ActionIds): MergedKeys => {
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

      if (mineAction !== undefined && provided(mineAction, actions)) {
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
