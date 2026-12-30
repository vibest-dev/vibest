// Our script in a live page, in a world the page cannot see. It draws nothing and never reads what is typed into
// fields: it reports which element is at a point, tracks where marked elements stand as the page scrolls or changes,
// and forwards only trusted clicks on links.
//
// `textOf` with its two tag sets is adapted from Prototypie, apps/native/crates/proto-web/src/mac/annotate.js at
// fae719262 (MIT); changed: it skips form fields and editable elements so user input is never read.
;(() => {
  "use strict"
  if (globalThis.vibest) return
  const tell = (t, data) => webkit.messageHandlers.vibest.postMessage(JSON.stringify({ t, ...data }))
  const D = document

  const NO_TEXT = new Set(["script", "style", "noscript", "template", "textarea", "select", "input"])
  const BLOCKISH = new Set([
    "address",
    "article",
    "aside",
    "blockquote",
    "br",
    "button",
    "dd",
    "details",
    "div",
    "dl",
    "dt",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "label",
    "li",
    "main",
    "nav",
    "ol",
    "option",
    "p",
    "pre",
    "section",
    "summary",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
    "ul",
  ])
  const isEditable = (el) => Boolean(el && (NO_TEXT.has(el.localName) || el.isContentEditable))
  // Text content without script, style, or user-editable fields, with spaces at block boundaries; stops early.
  const textOf = (el, max) => {
    if (!el || isEditable(el)) return ""
    let out = ""
    const walk = (node) => {
      for (let c = node.firstChild; c && out.length < max; c = c.nextSibling) {
        if (c.nodeType === 3) out += c.data
        else if (c.nodeType === 1) {
          if (isEditable(c)) continue
          const display = getComputedStyle(c).display
          if (display === "none") continue
          const gap = BLOCKISH.has(c.localName) || (display && display !== "inline" && display !== "contents")
          if (gap) out += " "
          walk(c)
          if (gap) out += " "
        }
      }
    }
    walk(el)
    return out.replace(/\s+/g, " ").trim()
  }

  // A selector that finds the element again: from the nearest unique id down, by place among siblings of the same tag.
  const pathOf = (el) => {
    const parts = []
    for (let n = el; n && n !== D.documentElement; n = n.parentElement) {
      if (n.id && D.querySelectorAll("#" + CSS.escape(n.id)).length === 1) {
        parts.unshift("#" + CSS.escape(n.id))
        break
      }
      if (n === D.body) {
        parts.unshift("body")
        break
      }
      const same = [...(n.parentElement?.children ?? [])].filter((other) => other.localName === n.localName)
      const name = CSS.escape(n.localName)
      parts.unshift(same.length > 1 ? `${name}:nth-of-type(${same.indexOf(n) + 1})` : name)
    }
    return parts.join(" > ") || "html"
  }

  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return [r.x, r.y, r.width, r.height]
  }
  const about = (el) => {
    const same = [...D.getElementsByTagName(el.localName)]
    return {
      path: pathOf(el),
      tag: el.localName,
      nth: same.indexOf(el),
      count: same.length,
      text: textOf(el, 400),
    }
  }
  const at = (x, y) => D.elementFromPoint(x, y) ?? D.documentElement

  // Marked elements tracked by stable mark id.
  const kept = new Map()
  let last = ""
  let waits = false
  const places = () => {
    waits = false
    const marks = [...kept].map(([number, { el }]) => ({ number, rect: el?.isConnected ? rectOf(el) : null }))
    const root = D.scrollingElement ?? D.documentElement
    const said = { at: [scrollX, scrollY], view: [root.clientWidth, root.clientHeight], marks }
    const words = JSON.stringify(said)
    if (words === last) return
    last = words
    tell("places", said)
  }
  const soon = () => {
    if (waits) return
    waits = true
    requestAnimationFrame(places)
  }
  addEventListener("scroll", soon, { capture: true, passive: true })
  addEventListener("resize", soon, { passive: true })
  addEventListener("load", soon, { capture: true })
  for (const name of ["transitionend", "animationend", "toggle"]) addEventListener(name, soon, { capture: true })
  new MutationObserver(soon).observe(D, { subtree: true, childList: true, attributes: true, characterData: true })
  new ResizeObserver(soon).observe(D.documentElement)

  // Capture only real user clicks on links; native navigation is otherwise cancelled so page scripts cannot navigate.
  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || event.button !== 0 || event.defaultPrevented) return
      const path = typeof event.composedPath === "function" ? event.composedPath() : []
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
      if (!raw || raw.startsWith("#")) return
      const href = typeof link.href === "string" ? link.href : link.href?.baseVal || ""
      if (!href) return
      try {
        const dest = new URL(href, location.href)
        if (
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

  const scrolls = (el, dx, dy) => {
    const style = getComputedStyle(el)
    const can = (how, room) => /auto|scroll/.test(how) && room > 0
    return (
      (dy !== 0 &&
        can(style.overflowY, dy > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop - 1 : el.scrollTop)) ||
      (dx !== 0 && can(style.overflowX, dx > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft - 1 : el.scrollLeft))
    )
  }

  globalThis.vibest = {
    over: (x, y) => tell("over", { rect: rectOf(at(x, y)) }),
    keep(number, place) {
      const el = at(place[0], place[1])
      kept.set(number, { el })
      tell("kept", { number, about: about(el), rect: rectOf(el), view: [innerWidth, innerHeight] })
      soon()
    },
    forget(number) {
      kept.delete(number)
      soon()
    },
    find(marks) {
      for (const { number, path } of marks) {
        let el = null
        try {
          el = D.querySelector(path)
        } catch {}
        kept.set(number, { el })
      }
      last = ""
      soon()
    },
    reveal(number) {
      const entry = kept.get(number)
      if (entry?.el?.isConnected) {
        entry.el.scrollIntoView({ block: "nearest", inline: "nearest" })
        soon()
      }
    },
    wheel(x, y, dx, dy) {
      let el = at(x, y)
      while (el && el !== D.body && el !== D.documentElement && !scrolls(el, dx, dy)) el = el.parentElement
      if (!el || el === D.body) el = D.scrollingElement ?? D.documentElement
      el.scrollBy({ left: dx, top: dy, behavior: "instant" })
    },
    restore(x, y) {
      let left = 60
      const stop = () => (left = 0)
      for (const name of ["wheel", "keydown", "mousedown"]) addEventListener(name, stop, { once: true, capture: true })
      const step = () => {
        if (left-- <= 0) return
        scrollTo({ left: x, top: y, behavior: "instant" })
        if (Math.abs(scrollY - y) > 1 || Math.abs(scrollX - x) > 1) requestAnimationFrame(step)
      }
      step()
    },
  }
  soon()
})()
