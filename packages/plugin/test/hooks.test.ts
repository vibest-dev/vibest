import { expect, test } from "vitest"

import { HOOKS } from "../src/domain.ts"

test('every hook is <domain>.hook("[experimental.]<action>.<before|after>")', () => {
  for (const names of Object.values(HOOKS))
    for (const name of names) expect(name).toMatch(/^(experimental\.)?[a-z]+\.(before|after)$/)
})
