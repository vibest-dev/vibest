const boot = () => {
  "use strict"

  if (globalThis.vibest) return

  const tell = (t, data) => webkit.messageHandlers.vibest.postMessage(JSON.stringify({ t, ...data }))
  const D = document
  const isWeb = location.protocol === "http:" || location.protocol === "https:"

  const NO_TEXT = new Set(["script", "style", "noscript", "template", "textarea", "select", "input", "iframe"])
  const SKIP_BOX = new Set(["script", "style", "noscript", "template"])

  const BLOCKISH = new Set(
    "address article aside blockquote br button dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr label li main nav ol option p pre section summary table tbody td tfoot th thead tr ul".split(
      " ",
    ),
  )

  const KINDS = {
    h1: "Heading",
    h2: "Heading",
    h3: "Heading",
    h4: "Heading",
    h5: "Heading",
    h6: "Heading",
    p: "Text",
    a: "Link",
    button: "Button",
    img: "Picture",
    picture: "Picture",
    canvas: "Picture",
    video: "Picture",
    iframe: "Embedded page",
    li: "Row",
    label: "Row",
    ul: "List",
    ol: "List",
    pre: "Code",
    code: "Code",
    input: "Field",
    textarea: "Field",
    select: "Field",
    header: "Header",
    footer: "Footer",
    nav: "Menu",
    table: "Table",
    article: "Card",
    svg: "Icon",
  }

  const STEP_SELECTOR = "h1,h2,h3,h4,h5,h6,p,a,button,img,article,li"
  const OUTLINE_PAD = 4
  const FIELD_GAP = 8
  const FIELD_MAX_W = 320
  const FIELD_TALL = 74
  const BAR_ROOM = 60
  const NAME_ROOM = 32
  const TALL_PART = 170

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const isPage = (el) => !el || el === D.body || el === D.documentElement
  const isEditable = (el) => Boolean(el && (NO_TEXT.has(el.localName) || el.isContentEditable))

  const textOf = (el, max) => {
    if (!el || isEditable(el)) return ""

    let out = ""

    const visit = (c) => {
      if (out.length >= max) return

      if (c.nodeType === 3) {
        out += c.data
      } else if (c.nodeType === 1) {
        if (isEditable(c)) return

        const display = getComputedStyle(c).display

        if (display === "none") return

        const gap = BLOCKISH.has(c.localName) || (display && display !== "inline" && display !== "contents")

        if (gap) out += " "

        if (c.localName === "slot") {
          const assigned = c.assignedNodes?.()

          if (assigned?.length) {
            for (const n of assigned) visit(n)
          } else {
            walk(c)
          }
        } else {
          walk(c)
        }

        if (gap) out += " "
      }
    }

    const walk = (node) => {
      const root = node.shadowRoot || node

      for (let c = root.firstChild; c && out.length < max; c = c.nextSibling) visit(c)
    }

    walk(el)

    return out.replace(/\s+/g, " ").trim()
  }

  const wordsOf = (el) => {
    const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()

    if (aria) return aria

    if (el.localName === "iframe") return (el.getAttribute("title") || "").replace(/\s+/g, " ").trim()

    return textOf(el, 400)
  }

  const kindOf = (el) => {
    if (el.isContentEditable) return "Field"

    const known = KINDS[el.localName]

    if (known) return known

    const w = wordsOf(el)

    if (!w) return "Area"

    return (el.shadowRoot || el).querySelector("h1,h2,h3,h4,h5,h6,p,li,div") ? "Area" : "Text"
  }

  const shortText = (s, n = 30) => {
    const chars = Array.from(s)

    if (chars.length <= n) return s

    const head = chars.slice(0, n).join("")
    const cut = head.replace(/\s+\S*$/, "")

    return (cut || head) + "…"
  }

  const labelOf = (el, n = 30) => {
    const k = kindOf(el)
    const w = shortText(wordsOf(el), n)

    return w ? `${k} “${w}”` : k
  }

  const isVisibleRect = (el) => {
    if (!el || !el.isConnected) return false

    if (el.checkVisibility) {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    } else {
      const own = getComputedStyle(el)

      if (own.visibility === "hidden" || own.visibility === "collapse") return false

      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const s = getComputedStyle(n)

        if (s.display === "none" || Number(s.opacity) === 0) return false
      }
    }

    const r = el.getBoundingClientRect()

    return r.width > 0 && r.height > 0
  }

  const visibleFront = (px, py) => {
    for (const node of D.elementsFromPoint(px, py)) {
      if (isPage(node)) return null

      if (isVisibleRect(node)) return node
    }

    return null
  }

  const pick = (x, y) => {
    let el = visibleFront(x, y)

    if (!el) return null

    el = el.closest("svg")?.parentElement?.closest("button,a,.tile,.block") || el.closest("svg") || el
    el = el.closest("button,a") || el

    while (
      !isPage(el) &&
      !el.matches("a,button,img,svg,video,canvas,iframe,input,textarea,select") &&
      getComputedStyle(el).display.startsWith("inline") &&
      el.parentElement &&
      !isPage(el.parentElement) &&
      textOf(el.parentElement, 400).length > textOf(el, 400).length
    ) {
      el = el.parentElement
    }

    return isPage(el) ? null : el
  }

  const wider = (el) => {
    let up = el?.parentElement

    if (!up) return null

    const a = el.getBoundingClientRect()

    while (up && !isPage(up)) {
      const b = up.getBoundingClientRect()

      if (b.width - a.width > 7 || b.height - a.height > 7) return up

      up = up.parentElement
    }

    return null
  }

  const reachOf = (el) => {
    const b = el.getBoundingClientRect()

    if (
      el.shadowRoot ||
      el.querySelector("div,p,ul,ol,li,img,svg,button,input,table,h1,h2,h3,h4,h5,h6") ||
      !textOf(el, 400)
    ) {
      return [b.left, b.right]
    }

    const r = D.createRange()

    r.selectNodeContents(el)

    const all = [...r.getClientRects()].filter((rect) => rect.width > 0)

    return all.length
      ? [Math.min(...all.map((rect) => rect.left)), Math.max(...all.map((rect) => rect.right))]
      : [b.left, b.right]
  }

  const hides = (el, x, y, w, h) => {
    let n = 0

    for (let v = y + 4; v < y + h; v += 12) {
      for (let u = x + 4; u < x + w; u += 16) {
        const e = D.elementFromPoint(u, v)

        if (!e || isPage(e) || e === el || e.contains(el) || el.contains(e)) continue

        const [left, right] = reachOf(e)

        if (u > left - 4 && u < right + 4) n++
      }
    }

    return n
  }

  const viewportSize = () => {
    const root = D.scrollingElement ?? D.documentElement

    return [root.clientWidth, root.clientHeight]
  }

  const isUncoveredIn = (el, b, x, y, bw, bh, vw, vh) => {
    let x1 = Math.max(x, b.left, 0)
    let y1 = Math.max(y, b.top, 0)
    let x2 = Math.min(x + bw, b.right, vw)
    let y2 = Math.min(y + bh, b.bottom, vh)

    if (x2 <= x1 || y2 <= y1) {
      x1 = Math.max(x - 8, b.left, 0)
      y1 = Math.max(y - 8, b.top, 0)
      x2 = Math.min(x + bw + 8, b.right, vw)
      y2 = Math.min(y + bh + 8, b.bottom, vh)

      if (x2 <= x1 || y2 <= y1) return false
    }

    const cx = (x1 + x2) / 2
    const cy = (y1 + y2) / 2
    const dx = (x2 - x1) * 0.2
    const dy = (y2 - y1) * 0.2
    const pts = [[cx, cy]]

    if (x2 - x1 >= 6 && y2 - y1 >= 6) {
      pts.push([x1 + dx, y1 + dy], [x2 - dx, y1 + dy], [x1 + dx, y2 - dy], [x2 - dx, y2 - dy])
    } else if (x2 - x1 >= 6) {
      pts.push([x1 + dx, cy], [x2 - dx, cy])
    } else if (y2 - y1 >= 6) {
      pts.push([cx, y1 + dy], [cx, y2 - dy])
    }

    return pts.some(([px, py]) => {
      const front = visibleFront(clamp(px, 0, vw - 0.5), clamp(py, 0, vh - 0.5))

      return Boolean(front && (front === el || el.contains(front)))
    })
  }

  const inBox = ([x, y, w, h]) => {
    const [vw, vh] = viewportSize()
    const bw = Math.max(w, 1)
    const bh = Math.max(h, 1)
    const area = bw * bh
    let best = null
    let bestArea = Infinity
    const all = [...(D.body?.querySelectorAll("*") ?? [])]
    const boxes = new Map()

    for (const el of all) {
      if (SKIP_BOX.has(el.localName)) continue

      if (el.closest("svg") && el.localName !== "svg") continue

      const b = el.getBoundingClientRect()

      if (b.width <= 0 || b.height <= 0) continue

      if (b.right <= x - 8 || b.left >= x + bw + 8 || b.bottom <= y - 8 || b.top >= y + bh + 8) continue

      if (!isVisibleRect(el) || !isUncoveredIn(el, b, x, y, bw, bh, vw, vh)) continue

      boxes.set(el, b)

      const iw = Math.min(x + bw, b.right) - Math.max(x, b.left)
      const ih = Math.min(y + bh, b.bottom) - Math.max(y, b.top)

      if (iw <= 0 || ih <= 0 || iw * ih < area * 0.6) continue

      const elArea = b.width * b.height

      if (elArea <= bestArea) {
        bestArea = elArea
        best = el
      }
    }

    const scope = best ?? D.body

    if (scope) {
      const inside = []

      for (const [el, b] of boxes) {
        if (el === scope || !scope.contains(el)) continue

        if (
          b.width * b.height > area * 0.2 &&
          b.left >= x - 8 &&
          b.right <= x + bw + 8 &&
          b.top >= y - 8 &&
          b.bottom <= y + bh + 8
        ) {
          inside.push(el)
        }
      }

      const top = inside.filter((el) => !inside.some((other) => other !== el && other.contains(el)))

      if (top.length === 1) best = top[0]
    }

    return best && !isPage(best) ? best : pick(x + bw / 2, y + bh / 2) || D.body
  }

  const placeField = (el, clickPt, boxRect = null, noBeside = false) => {
    const [W, vh] = viewportSize()
    const H = vh - BAR_ROOM
    const w = Math.min(FIELD_MAX_W, Math.max(160, W - 2 * FIELD_GAP))
    const b = el.getBoundingClientRect()

    const r = boxRect
      ? { x: boxRect[0], y: boxRect[1], w: boxRect[2], h: boxRect[3] }
      : {
          x: b.x - OUTLINE_PAD,
          y: b.y - OUTLINE_PAD,
          w: b.width + 2 * OUTLINE_PAD,
          h: b.height + 2 * OUTLINE_PAD,
        }

    const p = { x: clickPt[0], y: clickPt[1] }
    const [left, right] = boxRect ? [r.x, r.x + r.w] : reachOf(el)
    const last = Math.max(FIELD_GAP, W - w - FIELD_GAP)
    const near = clamp(p.x - 28, FIELD_GAP, last)
    const top = r.h > TALL_PART ? p.y - 20 : r.y
    const tops = r.h > TALL_PART ? [top] : [top, r.y + r.h - FIELD_TALL]

    const beside = noBeside
      ? []
      : [
          ...(right + FIELD_GAP <= last
            ? tops.map((y) => ["right", Math.max(right + FIELD_GAP, Math.min(r.x + r.w + FIELD_GAP, last)), y])
            : []),
          ...(left - FIELD_GAP - w >= FIELD_GAP ? tops.map((y) => ["left", left - FIELD_GAP - w, y]) : []),
        ]

    const free = beside.find(([, x, y]) => y >= FIELD_GAP && y + FIELD_TALL <= H && !hides(el, x, y, w, FIELD_TALL))

    if (free) {
      return { side: free[0], dx: free[1] - r.x, dy: free[2] - r.y }
    }

    const low = r.y + r.h + (noBeside ? 18 : FIELD_GAP)

    const how =
      r.h > TALL_PART && p.y < r.y + r.h - 30
        ? "at"
        : low + FIELD_TALL < H
          ? "below"
          : r.y - 36 - FIELD_TALL > 0
            ? "above"
            : "at"

    const yBySide = {
      below: low,
      above: r.y - NAME_ROOM - FIELD_TALL,
      at: p.y + 18,
    }

    const y = yBySide[how]
    const x = how !== "at" && hides(el, last, y, w, FIELD_TALL) < hides(el, near, y, w, FIELD_TALL) ? last : near

    return { side: how, dx: x - r.x, dy: y - r.y }
  }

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
      kind: kindOf(el),
      name: labelOf(el),
    }
  }

  const SNAP_PROPS =
    "fontFamily fontSize fontWeight fontStyle lineHeight letterSpacing textAlign color backgroundColor backgroundImage borderTopColor borderRightColor borderBottomColor borderLeftColor opacity padding borderRadius zoom".split(
      " ",
    )

  const hashStr = (s) => {
    let h = 2166136261

    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)

    return (h >>> 0).toString(36)
  }

  const snapOf = (el) => {
    const cs = getComputedStyle(el)
    const style = SNAP_PROPS.map((k) => cs[k]).join("|")
    const r = el.getBoundingClientRect()
    const [vw] = viewportSize()
    const markup = el.shadowRoot ? `${el.outerHTML}\0${el.shadowRoot.innerHTML}` : el.outerHTML

    return {
      markup: hashStr(markup),
      style: hashStr(style),
      size: [Math.round(r.width), Math.round(r.height)],
      vw: Math.round(vw),
    }
  }

  const kept = new Map()
  const address = () => location.href.split("#")[0]
  let keptAt = address()

  const turn = () => {
    if (!isWeb || keptAt === address()) return

    keptAt = address()
    kept.clear()
  }

  let hoveredEl = null
  let last = ""
  let lastMeta = ""
  let waits = false
  let dirtySnap = true

  const reportMeta = () => {
    if (!isWeb) return

    const said = { url: location.href, title: D.title || "" }
    const words = JSON.stringify(said)

    if (words === lastMeta) return

    lastMeta = words
    tell("meta", said)
  }

  const places = () => {
    waits = false
    turn()
    reportMeta()

    const refresh = dirtySnap

    dirtySnap = false

    const marks = [...kept].map(([number, entry]) => {
      if (entry.path && !entry.el?.isConnected) entry.el = D.querySelector(entry.path)

      const visible = isVisibleRect(entry.el)

      if (refresh || entry.snap === undefined) {
        entry.snap = visible ? snapOf(entry.el) : null
      } else if (!visible) {
        entry.snap = null
      }

      return {
        number,
        rect: visible ? rectOf(entry.el) : null,
        canWiden: visible && Boolean(wider(entry.el)),
        snap: entry.snap,
      }
    })

    const said = { at: [scrollX, scrollY], view: viewportSize(), marks }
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

  const dirtySoon = () => {
    dirtySnap = true
    soon()
  }

  addEventListener("scroll", soon, { capture: true, passive: true })
  addEventListener("resize", dirtySoon, { passive: true })
  addEventListener("load", dirtySoon, { capture: true })

  if (isWeb) {
    addEventListener("popstate", dirtySoon)
    addEventListener("hashchange", dirtySoon)
  }

  for (const name of ["transitionend", "animationend", "toggle"]) {
    addEventListener(name, dirtySoon, { capture: true })
  }

  new MutationObserver(dirtySoon).observe(D, { subtree: true, childList: true, attributes: true, characterData: true })

  if (D.documentElement) new ResizeObserver(dirtySoon).observe(D.documentElement)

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

  const scrolls = (el, dx, dy) => {
    const style = getComputedStyle(el)
    const can = (how, room) => /auto|scroll/.test(how) && room > 0

    return (
      (dy !== 0 &&
        can(style.overflowY, dy > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop - 1 : el.scrollTop)) ||
      (dx !== 0 && can(style.overflowX, dx > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft - 1 : el.scrollLeft))
    )
  }

  const emitOver = (el) => {
    hoveredEl = el && !isPage(el) ? el : null

    if (!hoveredEl) {
      tell("over", { rect: null, name: "", canWiden: false })

      return
    }

    tell("over", { rect: rectOf(hoveredEl), name: labelOf(hoveredEl), canWiden: Boolean(wider(hoveredEl)) })
  }

  const keepElement = (number, el, clickPt) => {
    turn()

    const [, vh] = viewportSize()
    const b0 = el.getBoundingClientRect()
    const hid = b0.bottom - (vh - 70)
    let pt = clickPt

    if (hid > 0 && b0.height < vh / 2) {
      const beforeY = scrollY

      scrollBy({ top: hid, behavior: "instant" })
      pt = [pt[0], pt[1] - (scrollY - beforeY)]
    }

    const r = rectOf(el)
    const place = placeField(el, pt)
    const snap = snapOf(el)

    kept.set(number, { el, was: [], at: [pt[0] - r[0], pt[1] - r[1]], snap })
    tell("kept", {
      number,
      about: about(el),
      rect: r,
      place,
      canWiden: Boolean(wider(el)),
      canNarrow: false,
      view: viewportSize(),
      snap,
    })
    soon()
  }

  const emitChanged = (number, entry) => {
    const r = rectOf(entry.el)
    const pt = [r[0] + entry.at[0], r[1] + entry.at[1]]
    const place = placeField(entry.el, pt)
    const snap = snapOf(entry.el)

    entry.snap = snap
    tell("changed", {
      number,
      about: about(entry.el),
      rect: r,
      place,
      canWiden: Boolean(wider(entry.el)),
      canNarrow: entry.was.length > 0,
      view: viewportSize(),
      snap,
    })
    soon()
  }

  const scrollTargetIntoView = (el, bounds = null) => {
    const targetRect = () => {
      const r = el.getBoundingClientRect()

      if (!bounds) return r

      const top = r.top + bounds[1]
      const left = r.left + bounds[0]
      const width = Math.max(bounds[2], 1)
      const height = Math.max(bounds[3], 1)

      return { top, bottom: top + height, left, right: left + width, width, height }
    }

    for (
      let parent = el.parentElement;
      parent && parent !== D.documentElement && parent !== D.scrollingElement;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent)

      if (/auto|scroll/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
        const br = parent.getBoundingClientRect()
        const r = targetRect()
        const topEdge = br.top + parent.clientTop
        const botEdge = topEdge + parent.clientHeight
        const padTop = Math.min(40, parent.clientHeight / 4)
        const padBot = Math.min(80, parent.clientHeight / 4)

        if (r.top < topEdge + padTop || r.bottom > botEdge - padBot) {
          parent.scrollTop += r.top - topEdge - Math.max(16, (parent.clientHeight - r.height) / 2.5)
        }
      }

      if (/auto|scroll/.test(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1) {
        const br = parent.getBoundingClientRect()
        const r = targetRect()
        const leftEdge = br.left + parent.clientLeft
        const rightEdge = leftEdge + parent.clientWidth
        const padX = Math.min(24, parent.clientWidth / 4)

        if (r.left < leftEdge + padX || r.right > rightEdge - padX) {
          parent.scrollLeft += r.left - leftEdge - Math.max(16, (parent.clientWidth - r.width) / 2.5)
        }
      }
    }

    const [vw, vh] = viewportSize()
    const b = targetRect()

    if (b.top < 40 || b.bottom > vh - 80) {
      scrollTo({ top: scrollY + b.top - Math.max(48, (vh - b.height) / 2.5), behavior: "instant" })
    }

    if (b.left < 24 || b.right > vw - 24) {
      scrollTo({ left: scrollX + b.left - Math.max(24, (vw - b.width) / 2.5), behavior: "instant" })
    }
  }

  globalThis.vibest = {
    over(x, y) {
      emitOver(pick(x, y))
    },
    clearOver() {
      hoveredEl = null
    },
    step(dir) {
      if (dir === "up") {
        const up = hoveredEl && wider(hoveredEl)

        if (up) emitOver(up)

        return
      }

      const delta = dir === "prev" ? -1 : 1

      const all = [...(D.body?.querySelectorAll(STEP_SELECTOR) ?? [])].filter((el) => isVisibleRect(el))

      if (!all.length) return

      let i = hoveredEl ? all.indexOf(hoveredEl) : -1

      if (i < 0) i = all.findIndex((el) => el.getBoundingClientRect().top >= 0) - delta

      const next = all[clamp(i + delta, 0, all.length - 1)]

      if (!next) return

      const [, vh] = viewportSize()
      const b = next.getBoundingClientRect()

      if (b.top < 40 || b.bottom > vh - 70) scrollBy({ top: b.top - vh / 3, behavior: "instant" })

      emitOver(next)
    },
    keep(number, place) {
      const el = pick(place[0], place[1])

      if (!el) {
        tell("missed", { number })

        return
      }

      keepElement(number, el, place)
    },
    keepDrawn(number, kind, rect, pt) {
      turn()

      const el = (kind === "arrow" ? pick(pt[0], pt[1]) : inBox(rect)) || D.body
      const before = rectOf(el)
      const [, vh] = viewportSize()
      const hid = rect[1] + rect[3] - (vh - 70)

      if (hid > 0 && rect[3] < vh / 2) {
        scrollBy({ top: hid, behavior: "instant" })
      }

      const r = rectOf(el)
      const shift = [before[0] - r[0], before[1] - r[1]]
      const box = [rect[0] - shift[0], rect[1] - shift[1], rect[2], rect[3]]
      const at = [pt[0] - shift[0], pt[1] - shift[1]]
      const place = placeField(el, at, box, kind !== "box")
      const snap = snapOf(el)

      kept.set(number, { el, was: [], at: [at[0] - r[0], at[1] - r[1]], snap })
      tell("kept", {
        number,
        about: about(el),
        rect: r,
        place,
        canWiden: false,
        canNarrow: false,
        shift,
        view: viewportSize(),
        snap,
      })
      soon()
    },
    keepOver(number) {
      if (!hoveredEl || !isVisibleRect(hoveredEl)) {
        tell("missed", { number })

        return
      }

      const r = hoveredEl.getBoundingClientRect()

      keepElement(number, hoveredEl, [r.x + Math.min(24, r.width / 2), r.y + Math.min(r.height, 40)])
    },
    widen(number) {
      const entry = kept.get(number)
      const up = entry && isVisibleRect(entry.el) && wider(entry.el)

      if (!up) return

      const a = entry.el.getBoundingClientRect()
      const b = up.getBoundingClientRect()

      entry.was.push(entry.el)
      entry.path = null
      entry.at = [entry.at[0] + a.x - b.x, entry.at[1] + a.y - b.y]
      entry.el = up
      emitChanged(number, entry)
    },
    narrow(number) {
      const entry = kept.get(number)
      const prev = entry?.was.pop()

      if (!prev || !isVisibleRect(prev)) return

      const a = entry.el.getBoundingClientRect()
      const b = prev.getBoundingClientRect()

      entry.at = [entry.at[0] + a.x - b.x, entry.at[1] + a.y - b.y]
      entry.el = prev
      entry.path = null
      emitChanged(number, entry)
    },
    forget(number) {
      kept.delete(number)
      soon()
    },
    find(marks) {
      turn()

      for (const { number, path } of marks) {
        let el = null

        try {
          el = D.querySelector(path)
        } catch {}

        kept.set(number, { el, path, was: [], at: [0, 0], snap: undefined })
      }

      last = ""
      dirtySoon()
    },
    reveal(number, bounds = null) {
      const entry = kept.get(number)

      if (entry?.el?.isConnected) {
        scrollTargetIntoView(entry.el, bounds)
        soon()
      }
    },
    peek(selector) {
      let el = null

      try {
        el = D.querySelector(selector)
      } catch {}

      if (!el || !isVisibleRect(el)) {
        tell("peek", { rect: null })

        return
      }

      scrollTargetIntoView(el, null)
      const [x, y, w, h] = rectOf(el)

      tell("peek", { rect: [x + scrollX, y + scrollY, w, h] })
      soon()
    },
    wheel(x, y, dx, dy) {
      if (hoveredEl) emitOver(null)

      let el = D.elementFromPoint(x, y)

      while (el && el !== D.body && el !== D.documentElement && !scrolls(el, dx, dy)) el = el.parentElement

      if (!el || el === D.body) el = D.scrollingElement ?? D.documentElement

      el.scrollBy({ left: dx, top: dy, behavior: "instant" })
    },
    restore(x, y) {
      let left = 60

      const stop = () => (left = 0)

      for (const name of ["wheel", "keydown", "mousedown"]) {
        addEventListener(name, stop, { once: true, capture: true })
      }

      const step = () => {
        if (left-- <= 0) return

        scrollTo({ left: x, top: y, behavior: "instant" })

        if (Math.abs(scrollY - y) > 1 || Math.abs(scrollX - x) > 1) requestAnimationFrame(step)
      }

      step()
    },
  }

  reportMeta()
  soon()
}

boot()
