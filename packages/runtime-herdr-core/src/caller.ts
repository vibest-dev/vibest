import { HC_CALLER_ENV as CALLER_ENV } from "@vibest/schema/caller-env"

import { hcTerminal, type HcTerminal } from "./terminal-runtime.ts"

export { CALLER_ENV }

export const terminalFrom = (
  env: Readonly<Record<string, string | undefined>>,
  defaultSocket?: string,
): HcTerminal | undefined => {
  const address = env.HC_TERMINAL_ID
  const socket = env.HC_TERMINAL_SOCKET

  return address !== undefined && address !== "" && socket !== undefined && socket !== ""
    ? hcTerminal(socket, address, defaultSocket)
    : undefined
}
