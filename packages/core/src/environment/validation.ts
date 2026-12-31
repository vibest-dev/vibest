import { Name as EnvironmentName } from "@vibest/schema/environment"
import { Schema } from "effect"

const UNSAFE = /[\p{Cc}\s]/u

export const nameProblem = (name: string) =>
  Schema.is(EnvironmentName)(name)
    ? undefined
    : `environment name ${JSON.stringify(name)}: use only letters, digits, -, _ and ., and not . or .. alone`

export const targetProblem = (target: string) => {
  const at = target.indexOf("@")

  if (target === "") return "the ssh target is empty"

  if (new TextEncoder().encode(target).length > 1024) return "the ssh target is longer than 1024 bytes"

  if (UNSAFE.test(target)) return "the ssh target has a space or a control character"

  if (target.startsWith("-")) return "the ssh target starts with -"

  if (at !== -1 && target.slice(0, at).includes(":"))
    return "the ssh target names a password; use a key (ssh-agent or ~/.ssh/config)"

  return undefined
}
