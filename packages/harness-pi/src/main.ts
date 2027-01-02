import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { Text } from "@earendil-works/pi-tui"

import { start, vibestMessage } from "./extension.ts"
import { PI } from "./pi.ts"

export const piMessage = vibestMessage((text) => new Text(text))

export default (api: ExtensionAPI) => {
  api.registerMessageRenderer("vibest", piMessage)

  return start(api, PI)
}
