const bootLinks = () => {
  "use strict"

  if (globalThis.vibest) return

  const D = document
  const isWeb = location.protocol === "http:" || location.protocol === "https:"
  const tell = (t, data) => webkit.messageHandlers.vibest.postMessage(JSON.stringify({ t, ...data }))

  const leaves = (event, link) => {
    const target = link.getAttribute("target") ?? D.querySelector("base[target]")?.getAttribute("target") ?? ""
    const own = !target || ["_self", "_top", "_parent"].includes(target.toLowerCase())

    return event.metaKey || event.shiftKey || (!own && !D.getElementsByName(target).length)
  }

  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || event.button !== 0 || event.defaultPrevented) return

      const path = event.composedPath?.() ?? []
      let link = null

      for (const node of path) {
        if (node instanceof Element && node.matches("a[href]")) {
          link = node

          break
        }
      }

      if (!link && event.target instanceof Element) link = event.target.closest("a[href]")

      if (!link) return

      const raw = (link.getAttribute("href") || "").trim()

      if (!raw || (!isWeb && raw.startsWith("#"))) return

      const href = link.href?.baseVal ?? link.href ?? ""

      if (!href) return

      try {
        const dest = new URL(href, location.href)

        if (isWeb) {
          if (link.hasAttribute("download")) return

          const inWindow = /^https?:$/.test(dest.protocol) && !leaves(event, link)

          if (inWindow || !/^(https?|mailto|tel|sms):$/.test(dest.protocol)) return
        } else if (
          dest.origin === location.origin &&
          dest.pathname === location.pathname &&
          dest.search === location.search &&
          dest.hash
        ) {
          return
        }
      } catch {}

      event.preventDefault()
      tell("link", { href })
    },
    { capture: true },
  )
}

bootLinks()
