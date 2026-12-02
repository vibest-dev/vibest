#!/usr/bin/env bun
import { runDaemonMain } from "./daemon.ts"

runDaemonMain(process.argv.slice(2))
