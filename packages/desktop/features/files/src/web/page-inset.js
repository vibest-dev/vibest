const bootInset = () => {
  "use strict"

  const api = globalThis.vibest

  if (!api || !api.inset || api.inset.name === "setInset") return

  const D = document
  const isWeb = location.protocol === "http:" || location.protocol === "https:"
  const prev = api.inset

  let wantedInset = 0
  let appliedInset = 0
  let appliedTarget = null
  let savedStyle = null
  let watching = false
  let pending = false
  let mo = null
  let ro = null

  const clearInset = () => {
    if (!appliedTarget) return

    if (savedStyle.pad) {
      appliedTarget.style.setProperty("padding-bottom", savedStyle.pad, savedStyle.padPrio)
    } else {
      appliedTarget.style.removeProperty("padding-bottom")
    }

    const root = D.documentElement

    if (root) {
      if (savedStyle.scrollPad) {
        root.style.setProperty("scroll-padding-bottom", savedStyle.scrollPad, savedStyle.scrollPadPrio)
      } else {
        root.style.removeProperty("scroll-padding-bottom")
      }
    }

    appliedTarget = null
    appliedInset = 0
    savedStyle = null
  }

  const syncInset = () => {
    const root = D.documentElement
    const sc = D.scrollingElement ?? root

    if (!root || !sc || wantedInset <= 0) {
      clearInset()

      return
    }

    const rootStyle = getComputedStyle(root)
    const body = D.body
    const bodyStyle = body ? getComputedStyle(body) : null
    const rootPropagates = rootStyle.overflowX === "visible" && rootStyle.overflowY === "visible"
    const viewOverflowY = rootPropagates && bodyStyle ? bodyStyle.overflowY : rootStyle.overflowY

    if (viewOverflowY === "hidden" || viewOverflowY === "clip") {
      clearInset()

      return
    }

    const naturalScrollH = sc.scrollHeight - appliedInset

    if (naturalScrollH <= sc.clientHeight + 1) {
      clearInset()

      return
    }

    const rootH = root.getBoundingClientRect().height - (appliedTarget === root ? appliedInset : 0)
    const bodyH = body ? body.getBoundingClientRect().height - (appliedTarget === body ? appliedInset : 0) : 0
    const target = body && rootH < naturalScrollH - 1 && bodyH > rootH + 1 ? body : root

    if (appliedTarget === target && appliedInset === wantedInset) return

    if (appliedTarget && appliedTarget !== target) clearInset()

    if (!appliedTarget) {
      savedStyle = {
        pad: target.style.getPropertyValue("padding-bottom"),
        padPrio: target.style.getPropertyPriority("padding-bottom"),
        scrollPad: root.style.getPropertyValue("scroll-padding-bottom"),
        scrollPadPrio: root.style.getPropertyPriority("scroll-padding-bottom"),
        basePad: parseFloat(getComputedStyle(target).paddingBottom) || 0,
      }
    }

    target.style.setProperty("padding-bottom", `${savedStyle.basePad + wantedInset}px`, "important")
    root.style.setProperty("scroll-padding-bottom", `${wantedInset}px`, "important")
    appliedTarget = target
    appliedInset = wantedInset
  }

  const schedule = () => {
    if (pending) return

    pending = true
    requestAnimationFrame(() => {
      pending = false
      syncInset()
    })
  }

  const syncWatch = () => {
    if (wantedInset > 0 && !watching) {
      watching = true
      mo = new MutationObserver(schedule)
      mo.observe(D, { subtree: true, childList: true, attributes: true, characterData: true })

      if (D.documentElement) {
        ro = new ResizeObserver(schedule)
        ro.observe(D.documentElement)
      }

      addEventListener("resize", schedule, { passive: true })
      addEventListener("load", schedule, { capture: true })

      if (isWeb) {
        addEventListener("popstate", schedule)
        addEventListener("hashchange", schedule)
      }
    } else if (wantedInset <= 0 && watching) {
      watching = false
      mo?.disconnect()
      ro?.disconnect()
      mo = null
      ro = null
      removeEventListener("resize", schedule)
      removeEventListener("load", schedule, { capture: true })

      if (isWeb) {
        removeEventListener("popstate", schedule)
        removeEventListener("hashchange", schedule)
      }
    }
  }

  api.inset = function setInset(px) {
    wantedInset = Number.isFinite(px) && px > 0 ? px : 0
    syncWatch()
    syncInset()
    prev(wantedInset)
  }
}

bootInset()
