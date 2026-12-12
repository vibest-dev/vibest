import { expect, test } from "vitest"

import { type AgentHooks, HOOKS, type MachineHooks, type SessionHooks, type ToolHooks } from "../src/domain.ts"

type Unlisted = [
  Exclude<keyof SessionHooks, (typeof HOOKS.session)[number]>,
  Exclude<keyof AgentHooks, (typeof HOOKS.agent)[number]>,
  Exclude<keyof ToolHooks, (typeof HOOKS.tool)[number]>,
  Exclude<keyof MachineHooks, (typeof HOOKS.machine)[number]>,
]

const everyHookListed: Unlisted extends [never, never, never, never] ? true : false = true

test('every hook is <domain>.hook("[experimental.]<action>.<before|after>")', () => {
  expect(everyHookListed).toBe(true)

  for (const names of Object.values(HOOKS))
    for (const name of names) expect(name).toMatch(/^(experimental\.)?[a-z]+\.(before|after)$/)
})
