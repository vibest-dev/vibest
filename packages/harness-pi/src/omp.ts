import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"

import { start, vibestMessage } from "./extension.ts"
import type { HostFacts } from "./pi.ts"

export const OMP: HostFacts = {
  id: "omp",
  name: "oh-my-pi",
  terminalCommands: [
    "settings",
    "model",
    "switch",
    "plan",
    "tree",
    "branch",
    "fork",
    "export",
    "share",
    "copy",
    "rename",
    "session",
    "usage",
    "stats",
    "changelog",
    "hotkeys",
    "tools",
    "context",
    "extensions",
    "agents",
    "login",
    "logout",
    "mcp",
    "new",
    "resume",
    "clear",
    "quit",
  ],
  settlesOnAgentEnd: true,
  plainQuestions: true,
}

export default (api: ExtensionAPI) => {
  api.registerMessageRenderer(
    "vibest",
    vibestMessage((text) => text),
  )

  return start(api, OMP)
}
