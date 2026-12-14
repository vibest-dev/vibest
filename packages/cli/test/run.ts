import * as Fakes from "@vibest/cli/fakes/fakes"

import { binary } from "../script/workspace.ts"

const mainTs = require.resolve("../src/main.ts")
export const runVibest = Fakes.runVibest(binary)
export const runVibestd = Fakes.runVibestd(mainTs)
export const stopRecorded = Fakes.stopRecorded(mainTs)
