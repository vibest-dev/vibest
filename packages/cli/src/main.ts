#!/usr/bin/env bun
import { walkTrace } from "@vibest/util/walk-trace"

import { runVibestd } from "./vibestd.ts"

walkTrace("vibestd main reached (since the process started)", Math.round(performance.timeOrigin))
runVibestd(process.argv.slice(2))
