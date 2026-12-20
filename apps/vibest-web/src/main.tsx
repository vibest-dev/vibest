import "@vibest/ui/styles.css"
import { browserLayer, promiseApi } from "@vibest/app-api/api"
import { newQueryClient } from "@vibest/app-api/context"
import { LiveStore } from "@vibest/app-api/live"
import { invalidateFor } from "@vibest/app-api/queries"
import { SeenStore } from "@vibest/app-api/seen"
import { applyStoredTheme } from "@vibest/ui"
import { ManagedRuntime } from "effect"
import { createRoot } from "react-dom/client"

import { App, createAppRouter, toasts } from "./app.tsx"

const runtime = ManagedRuntime.make(browserLayer({ expired: () => live.signedOut() }))
const api = promiseApi(runtime)
const queryClient = newQueryClient()
const live = new LiveStore(api, invalidateFor(queryClient))
const root = document.getElementById("app")

applyStoredTheme()

void live.start()

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js")

if (root)
  createRoot(root).render(
    <App
      queryClient={queryClient}
      router={createAppRouter()}
      services={{ api, live, notify: toasts, seen: new SeenStore() }}
    />,
  )
