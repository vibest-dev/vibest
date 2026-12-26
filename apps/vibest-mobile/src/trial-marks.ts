import type { Api } from "@vibest/app-api/api"
import type { Fleet } from "@vibest/app-api/fleet"

export const mark = (what: string, detail = ""): void => {
  void fetch("http://127.0.0.1:8933/", {
    method: "POST",
    body: JSON.stringify({ what, detail, at: Date.now() }),
  }).catch(() => undefined)
}

export const watched = (fleet: Fleet): (() => void) => {
  let last = ""

  const unhear = fleet.hear((item) => {
    mark(item.type === "server.connected" ? "lists" : "event", item.type)
  })

  const unwatch = fleet.subscribe(() => {
    const now = fleet
      .seen()
      .map(({ state, problem }) => problem?.type ?? (state.note || "live"))
      .join()

    if (now === last) return
    last = now
    mark("state", now)
  })

  return () => {
    unhear()
    unwatch()
  }
}

export const marked = (api: Api): Api => ({
  ...api,
  sendToSession: (request) => {
    mark("send")

    return api.sendToSession(request).then(() => mark("sent"))
  },
  followWriting: (request, each, signal) => {
    let writes = false

    return api.followWriting(
      request,
      (live) => {
        if (live.parts.length > 0 && !writes) mark("writing")
        writes = live.parts.length > 0
        each(live)
      },
      signal,
    )
  },
})
