import { compile } from "@vibest/a2ui/compile"

addEventListener("message", (event: MessageEvent<string>) => postMessage(compile(event.data)))
