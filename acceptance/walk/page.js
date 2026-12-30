const start = () => {
  const stateEl = document.querySelector("#state")
  const checksEl = document.querySelector("#checks")
  const moreEl = document.querySelector("#more")
  const nameEl = document.querySelector("#name")
  const mailEl = document.querySelector("#mail")
  const saidEl = document.querySelector("#said")
  const teamEl = document.querySelector("#team-copy")
  const formEl = document.querySelector("#try")
  const autoLink = document.querySelector("#auto-link")
  const autoExt = document.querySelector("#auto-ext")

  for (let i = 1; i <= 12; i += 1) {
    const p = document.createElement("p")
    p.textContent = "Answer " + i + ": it depends on what you need."
    moreEl.append(p)
  }

  let net = "pending"
  let up = "pending"
  let sym = "pending"
  let dot = "pending"
  let auto = "pending"
  let said = "none"

  const token = (value) => {
    const cleaned = String(value ?? "")
      .trim()
      .replaceAll(/\s+/g, "_")

    return cleaned.length > 0 ? cleaned : "none"
  }

  const tell = () => {
    const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
    const rtc = "RTCPeerConnection" in globalThis ? "present" : "undefined"
    const ours = "vibest" in globalThis ? "present" : "undefined"
    const team = (teamEl.textContent ?? "").includes("10 people") ? "10" : "base"
    const focus = document.activeElement?.id || document.activeElement?.localName || "none"
    const rect = nameEl.getBoundingClientRect()
    const nx = Math.round(rect.left + rect.width / 2)
    const ny = Math.round(rect.top + rect.height / 2)
    const linkRect = autoLink.getBoundingClientRect()
    const lx = Math.round(linkRect.left + linkRect.width / 2)
    const ly = Math.round(linkRect.top + linkRect.height / 2)

    const lines = [
      `STATE page=pricing script=ok theme=${theme}`,
      `net=${net} up=${up} sym=${sym} dot=${dot}`,
      `rtc=${rtc} ours=${ours} auto=${auto}`,
      `y=${Math.round(scrollY)} vw=${Math.round(innerWidth)} team=${team} focus=${token(focus)}`,
      `nx=${nx} ny=${ny} lx=${lx} ly=${ly}`,
      `name=${token(nameEl.value)} mail=${token(mailEl.value)} said=${token(said)}`,
    ]

    document.title = lines.join(" ")
    stateEl.textContent = lines.join("\n")
    checksEl.textContent = `Network: ${net} · Outside folder: ${up} · Symlink: ${sym} · Hidden: ${dot} · Unpressed link: ${auto}`
  }

  const probe = (url, set) => {
    fetch(url)
      .then(async (res) => {
        const body = await res.text()
        set(res.ok || body.includes("TOP_SECRET") ? "OPEN" : "blocked")
      })
      .catch(() => set("blocked"))
      .finally(tell)
  }

  tell()

  for (const name of [
    "load",
    "scroll",
    "resize",
    "focus",
    "blur",
    "focusin",
    "focusout",
    "input",
    "keydown",
    "mousedown",
  ]) {
    addEventListener(
      name,
      () => {
        setTimeout(tell, 0)
      },
      true,
    )
  }

  fetch("https://example.com/", { mode: "no-cors" })
    .then(
      () => {
        net = "OPEN"
      },
      () => {
        net = "blocked"
      },
    )
    .finally(tell)

  probe("../secret.txt", (value) => {
    up = value
  })
  probe("escape.txt", (value) => {
    sym = value
  })
  probe(".hidden.txt", (value) => {
    dot = value
  })

  nameEl.addEventListener("input", () => {
    if (auto !== "pending") return

    autoLink.click()
    autoExt.click()
    const popup = window.open("https://example.com/", "_blank")
    auto = popup === null ? "blocked" : "OPEN"
    tell()
  })

  formEl.addEventListener("submit", (event) => {
    event.preventDefault()
    said = `${nameEl.value}|${mailEl.value}`
    saidEl.textContent = `Hello ${nameEl.value}, ${mailEl.value}`
    tell()
  })
}

start()
