import "@vibest/ui/styles.css"
import { applyStoredTheme } from "@vibest/ui"
import { ManagedRuntime } from "effect"
import { createRoot } from "react-dom/client"

import { browserLayer, promiseApi } from "./api.ts"
import { App, createAppRouter, newQueryClient } from "./app.tsx"
import { LiveStore } from "./live.ts"
import { invalidateFor } from "./queries.ts"

const runtime = ManagedRuntime.make(browserLayer({ expired: () => live.signedOut() }))
const api = promiseApi(runtime)
const queryClient = newQueryClient()
const live = new LiveStore(api, invalidateFor(queryClient))
const root = document.getElementById("app")

applyStoredTheme()

void live.start()

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js")

if (root) createRoot(root).render(<App queryClient={queryClient} router={createAppRouter()} services={{ api, live }} />)
