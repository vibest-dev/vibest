import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const PHASE = process.env.WALK_PHASE ?? "after"
const OUT = "/tmp/out"
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const results = []

const sh = async (argv, cwd = HOME, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])

  return { out, err, code, text: out + err }
}

const json = async (argv, cwd) => {
  const r = await sh(argv, cwd)

  try {
    return JSON.parse(r.out)
  } catch {
    return { error: r.code, text: r.text.slice(0, 800) }
  }
}

const formsOf = async (id, repo) => {
  const page = await json(["vibest", "api", "experimental.session.form.list", "--session-id", id], repo)

  return page.data ?? page.forms ?? (Array.isArray(page) ? page : [])
}

const sessionOf = async (id, repo) => {
  const got = await json(["vibest", "api", "session.get", "--session-id", id], repo)

  return got.session ?? got
}

const listSessions = async (repo) => {
  const got = await json(["vibest", "ls", "--stopped", "--full"], repo)

  return got.data ?? got.sessions ?? []
}

const screenOf = async (id, repo) => (await sh(["vibest", "read", id], repo)).out

const save = (dir, name, text) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), name.endsWith(".txt") ? text : JSON.stringify(text, null, 2))
}

const waitUntil = async (test, ms, step = 150) => {
  const began = Date.now()
  let last

  while (Date.now() - began < ms) {
    last = await test()

    if (last) return { ok: true, value: last, ms: Date.now() - began }
    await Bun.sleep(step)
  }

  return { ok: false, value: last, ms: Date.now() - began }
}

const modelTurns = () => {
  try {
    return fs
      .readFileSync("/tmp/out/model-turns.jsonl", "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

const turnsSince = (n) => modelTurns().slice(n)

const answerTexts = (turns, needle) => turns.filter((t) => (t.lastUser ?? "").includes(needle)).map((t) => t.lastUser)

const onboardAgy = async (repo) => {
  const hc = async (...args) => (await sh(["hc", ...args], repo)).out
  say("hc run", (await hc("run", "--bg", "--keep", "--name", "agy0")).slice(0, 200))
  await hc("send", "agy0", "cd " + repo + " && agy")

  for (let n = 0; n < 14; n++) {
    await Bun.sleep(3500)
    const seen = await hc("read", "agy0")
    save(path.join(OUT, "agy"), "onboard-" + n + ".txt", seen)

    if (/\? for shortcuts/i.test(seen)) break
    await hc("keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
  }

  await hc("send", "--force", "agy0", "/exit")
  await Bun.sleep(2000)
}

const openSession = async (h, first) => {
  const repo = path.join(HOME, "Projects", h, "shop")
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", first], repo, 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.text)?.[0]
  say(h, "opened", id, opened.code, opened.err.slice(0, 300))

  if (!id) return undefined

  const ready = await waitUntil(async () => {
    const s = await sessionOf(id, repo)

    return s?.execution?.outcome ? s : undefined
  }, 60000)

  const session = await sessionOf(id, repo)
  const t = session?.terminal?.id ?? session?.terminal?.address ?? /\bt\d+\b/.exec(JSON.stringify(session))?.[0]

  return { id, t, repo, session, ready }
}

const stopSession = async (id, repo) => {
  await sh(["vibest", "stop", id], repo)
}

const shot = async (dir, name, id, repo) => {
  const text = await screenOf(id, repo)
  save(dir, name + ".txt", text)

  return text
}

const keys = async (t, repo, ...names) => {
  const r = await sh(["hc", "keys", t, ...names], repo)

  if (r.code !== 0) say("hc keys", names.join(" "), r.code, r.err.slice(0, 200))
}

const send = async (id, repo, text) => {
  const r = await sh(["vibest", "send", id, "--", text], repo)

  if (r.code !== 0) say("send", r.code, r.err.slice(0, 300))

  return r
}

const waitForm = async (id, repo, ms = 40000) =>
  waitUntil(async () => {
    const forms = await formsOf(id, repo)

    return forms.length > 0 ? forms : undefined
  }, ms)

const waitNoForm = async (id, repo, ms = 30000) =>
  waitUntil(async () => {
    const forms = await formsOf(id, repo)

    return forms.length === 0 ? true : undefined
  }, ms)

const waitIdle = async (id, repo, after, ms = 40000) =>
  waitUntil(async () => {
    const s = await sessionOf(id, repo)
    const e = s?.execution

    if (e && e.outcome && (after === undefined || (e.executionId ?? 0) > after)) return s

    return undefined
  }, ms)

const waitBlocked = async (id, repo, ms = 40000) =>
  waitUntil(async () => {
    const s = await sessionOf(id, repo)
    const screen = await screenOf(id, repo)

    if (s?.needs === "answer" || s?.status === "blocked" || /Which colour|What size|Question 1\//.test(screen))
      return { s, screen }

    return undefined
  }, ms)

const record = (row) => {
  results.push(row)
  say("RESULT", JSON.stringify(row))
}

const pickSecond = async (s) => {
  await keys(s.t, s.repo, "down")
  await Bun.sleep(400)
  await keys(s.t, s.repo, "enter")
}

const case1 = async (h) => {
  const dir = path.join(OUT, PHASE, h, "1-outside")
  const s = await openSession(h, "What do we sell?")

  if (!s) return record({ phase: PHASE, h, case: 1, ok: false, why: "session did not start" })
  const beforeTurns = modelTurns().length
  await send(s.id, s.repo, "Ask me which colour.")
  const askedAt = Date.now()
  const blocked = await waitBlocked(s.id, s.repo, 45000)
  const listed = await waitForm(s.id, s.repo, PHASE === "after" ? 20000 : 8000)
  const listedMs = listed.ok ? Date.now() - askedAt : null
  const forms = listed.ok ? listed.value : await formsOf(s.id, s.repo)
  const before = await shot(dir, "01-asked", s.id, s.repo)
  save(dir, "01-forms.json", forms)
  save(dir, "01-session.json", await sessionOf(s.id, s.repo))

  if (PHASE === "before") {
    await pickSecond(s)
    await waitIdle(s.id, s.repo, s.session.execution?.executionId, 30000)
    const after = await shot(dir, "02-terminal-answer", s.id, s.repo)
    record({
      phase: PHASE,
      h,
      case: 1,
      listed: Array.isArray(forms) ? forms.length : forms,
      listedMs,
      blocked: Boolean(blocked.ok),
      terminalHasQuestion: /Which colour|Red paint|Question/.test(before),
      after: after.slice(-400),
    })
    await stopSession(s.id, s.repo)

    return
  }

  if (!listed.ok) {
    record({ phase: PHASE, h, case: 1, ok: false, why: "form not listed", listedMs, screen: before.slice(-500) })
    await stopSession(s.id, s.repo)

    return
  }

  const form = forms[0]
  const field = form.fields?.[0]
  const choice = field?.options?.[1]?.value ?? field?.options?.[1]?.label ?? "Green paint"

  const reply = await sh(
    [
      "vibest",
      "api",
      "experimental.session.form.reply",
      "--session-id",
      s.id,
      "--form-id",
      form.id,
      "--data",
      JSON.stringify({ answer: { [field.key]: choice } }),
    ],
    s.repo,
  )

  save(dir, "02-reply.json", { code: reply.code, out: reply.out, err: reply.err, choice })
  const gone = await waitNoForm(s.id, s.repo, 25000)
  await Bun.sleep(1500)
  const mid = await shot(dir, "02-after-reply", s.id, s.repo)

  const done = await waitUntil(async () => {
    const texts = answerTexts(turnsSince(beforeTurns), choice)
    const sess = await sessionOf(s.id, s.repo)

    if (texts.length > 0 && sess?.execution?.outcome) return { texts, sess }

    return undefined
  }, 40000)

  const after = await shot(dir, "03-after-answer", s.id, s.repo)
  const turns = turnsSince(beforeTurns)
  save(
    dir,
    "03-turns.json",
    turns.map((t) => ({ at: t.at, lastUser: t.lastUser, answer: t.answer })),
  )
  save(dir, "03-session.json", await sessionOf(s.id, s.repo))
  const texts = answerTexts(turns, choice)
  const interrupted = turns.length
  record({
    phase: PHASE,
    h,
    case: 1,
    ok: listed.ok && reply.code === 0 && gone.ok && texts.length === 1,
    listedMs,
    reply: reply.code,
    formGone: gone.ok,
    answerArrivals: texts.length,
    answerText: texts[0] ?? null,
    modelTurns: interrupted,
    formGoneMs: gone.ms,
    doneMs: done.ms,
    terminalBefore: before
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    terminalAfter: after
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    mid: mid
      .split("\n")
      .filter((l) => l.trim())
      .slice(-6),
  })
  await stopSession(s.id, s.repo)
}

const case2 = async (h) => {
  const dir = path.join(OUT, PHASE, h, "2-terminal")
  const s = await openSession(h, "What do we sell?")

  if (!s) return record({ phase: PHASE, h, case: 2, ok: false, why: "session did not start" })
  const beforeTurns = modelTurns().length
  await send(s.id, s.repo, "Ask me which colour.")
  const listed = await waitForm(s.id, s.repo, 25000)
  await waitBlocked(s.id, s.repo, 20000)
  const before = await shot(dir, "01-asked", s.id, s.repo)
  save(dir, "01-forms.json", listed.ok ? listed.value : await formsOf(s.id, s.repo))
  await pickSecond(s)
  const gone = await waitNoForm(s.id, s.repo, 25000)
  const idle = await waitIdle(s.id, s.repo, s.session.execution?.executionId, 30000)
  await Bun.sleep(1500)
  const after = await shot(dir, "02-answered", s.id, s.repo)
  const turns = turnsSince(beforeTurns)
  save(
    dir,
    "02-turns.json",
    turns.map((t) => ({ at: t.at, lastUser: t.lastUser, answer: t.answer })),
  )

  const extra = turns.filter(
    (t) => /Green paint|Blue paint|Red paint/.test(t.lastUser ?? "") && !/Ask me which colour/.test(t.lastUser ?? ""),
  )

  record({
    phase: PHASE,
    h,
    case: 2,
    ok: listed.ok && gone.ok && extra.length === 0 && Boolean(idle.ok),
    listed: listed.ok,
    formGone: gone.ok,
    extraMessages: extra.map((t) => t.lastUser),
    idle: idle.ok,
    summary: idle.value?.execution?.summary ?? null,
    terminalBefore: before
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    terminalAfter: after
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
  })
  await stopSession(s.id, s.repo)
}

const case3 = async (h) => {
  const dir = path.join(OUT, PHASE, h, "3-several")
  const s = await openSession(h, "What do we sell?")

  if (!s) return record({ phase: PHASE, h, case: 3, ok: false, why: "session did not start" })
  const beforeTurns = modelTurns().length
  await send(s.id, s.repo, "Ask me size and toppings.")
  const listed = await waitForm(s.id, s.repo, 25000)
  await waitBlocked(s.id, s.repo, 20000)
  const before = await shot(dir, "01-asked", s.id, s.repo)
  const forms = listed.ok ? listed.value : await formsOf(s.id, s.repo)
  save(dir, "01-forms.json", forms)

  if (!listed.ok) {
    record({ phase: PHASE, h, case: 3, ok: false, why: "form not listed", screen: before.slice(-500) })
    await stopSession(s.id, s.repo)

    return
  }

  const form = forms[0]
  const answer = {}

  for (const field of form.fields ?? []) {
    if (field.type === "multiselect") answer[field.key] = [field.options[0].value, field.options[2].value]
    else answer[field.key] = field.options[2]?.value ?? field.options.at(-1).value
  }

  const reply = await sh(
    [
      "vibest",
      "api",
      "experimental.session.form.reply",
      "--session-id",
      s.id,
      "--form-id",
      form.id,
      "--data",
      JSON.stringify({ answer }),
    ],
    s.repo,
  )

  save(dir, "02-reply.json", { code: reply.code, out: reply.out, err: reply.err, answer })
  const gone = await waitNoForm(s.id, s.repo, 30000)

  const done = await waitUntil(async () => {
    const texts = turnsSince(beforeTurns).filter(
      (t) => /Large|Cheese|Peppers|Size:/.test(t.lastUser ?? "") && !/Ask me size/.test(t.lastUser ?? ""),
    )

    const sess = await sessionOf(s.id, s.repo)

    if (texts.length > 0 && sess?.execution?.outcome) return { texts, sess }

    return undefined
  }, 45000)

  const after = await shot(dir, "03-after", s.id, s.repo)
  const turns = turnsSince(beforeTurns)
  save(
    dir,
    "03-turns.json",
    turns.map((t) => ({ at: t.at, lastUser: t.lastUser, answer: t.answer })),
  )

  const texts = turns
    .filter((t) => /Large|Cheese|Peppers|Size:/.test(t.lastUser ?? "") && !/Ask me size/.test(t.lastUser ?? ""))
    .map((t) => t.lastUser)

  record({
    phase: PHASE,
    h,
    case: 3,
    ok: reply.code === 0 && gone.ok && texts.length === 1,
    fields: (form.fields ?? []).map((f) => ({
      key: f.key,
      type: f.type,
      options: (f.options ?? []).map((o) => o.label),
    })),
    answer,
    reply: reply.code,
    formGone: gone.ok,
    answerArrivals: texts.length,
    answerText: texts[0] ?? null,
    terminalBefore: before
      .split("\n")
      .filter((l) => l.trim())
      .slice(-10),
    terminalAfter: after
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    done: Boolean(done.ok),
  })
  await stopSession(s.id, s.repo)
}

const case4 = async (h) => {
  const dir = path.join(OUT, PHASE, h, "4-cancel")
  const s = await openSession(h, "What do we sell?")

  if (!s) return record({ phase: PHASE, h, case: 4, ok: false, why: "session did not start" })
  const beforeTurns = modelTurns().length
  await send(s.id, s.repo, "Ask me which colour.")
  const listed = await waitForm(s.id, s.repo, 25000)
  await waitBlocked(s.id, s.repo, 20000)
  const before = await shot(dir, "01-asked", s.id, s.repo)
  const forms = listed.ok ? listed.value : await formsOf(s.id, s.repo)
  save(dir, "01-forms.json", forms)

  if (!listed.ok) {
    record({ phase: PHASE, h, case: 4, ok: false, why: "form not listed", screen: before.slice(-500) })
    await stopSession(s.id, s.repo)

    return
  }

  const form = forms[0]

  const cancel = await sh(
    ["vibest", "api", "experimental.session.form.cancel", "--session-id", s.id, "--form-id", form.id],
    s.repo,
  )

  save(dir, "02-cancel.json", { code: cancel.code, out: cancel.out, err: cancel.err })
  const gone = await waitNoForm(s.id, s.repo, 25000)
  await Bun.sleep(2500)
  const mid = await shot(dir, "02-after-cancel", s.id, s.repo)
  const sess = await sessionOf(s.id, s.repo)
  save(dir, "02-session.json", sess)
  const turns = turnsSince(beforeTurns)
  save(
    dir,
    "02-turns.json",
    turns.map((t) => ({ at: t.at, lastUser: t.lastUser, answer: t.answer })),
  )

  const extra = turns.filter(
    (t) =>
      /Green paint|Blue paint|Red paint|best judgment|Skipped/.test(t.lastUser ?? "") &&
      !/Ask me which colour/.test(t.lastUser ?? ""),
  )

  await send(s.id, s.repo, "Say hello, please.")

  const hello = await waitUntil(async () => {
    const now = await sessionOf(s.id, s.repo)

    return now?.execution?.summary?.includes("Hello again") ? now : undefined
  }, 30000)

  const after = await shot(dir, "03-hello", s.id, s.repo)
  record({
    phase: PHASE,
    h,
    case: 4,
    ok: cancel.code === 0 && gone.ok && extra.length === 0,
    cancel: cancel.code,
    formGone: gone.ok,
    extraMessages: extra.map((t) => t.lastUser),
    stateAfter: { status: sess?.status, needs: sess?.needs, execution: sess?.execution },
    hello: Boolean(hello.ok),
    terminalBefore: before
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    terminalAfterCancel: mid
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8),
    terminalHello: after
      .split("\n")
      .filter((l) => l.trim())
      .slice(-6),
  })
  await stopSession(s.id, s.repo)
}

const case5 = async (h) => {
  const dir = path.join(OUT, PHASE, h, "5-helper")
  const s = await openSession(h, "What do we sell?")

  if (!s) return record({ phase: PHASE, h, case: 5, ok: false, why: "session did not start" })
  const known = new Set((await listSessions(s.repo)).map((row) => row.sessionId))
  await send(s.id, s.repo, "Ask a helper to pick a colour.")

  const helperWait = await waitUntil(async () => {
    const all = await listSessions(s.repo)
    const helper = all.find((row) => !known.has(row.sessionId) && row.sessionId !== s.id)

    return helper
  }, 50000)

  save(dir, "01-sessions.json", await listSessions(s.repo))

  if (!helperWait.ok) {
    await shot(dir, "01-parent", s.id, s.repo)
    record({ phase: PHASE, h, case: 5, ok: false, why: "helper did not start", parent: await sessionOf(s.id, s.repo) })
    await stopSession(s.id, s.repo)

    return
  }

  const helper = helperWait.value
  const hid = helper.sessionId
  const asked = await waitBlocked(hid, s.repo, 50000)
  const listed = await waitForm(hid, s.repo, PHASE === "after" ? 20000 : 8000)
  const forms = listed.ok ? listed.value : await formsOf(hid, s.repo)
  const helperSession = await sessionOf(hid, s.repo)
  const parentSession = await sessionOf(s.id, s.repo)
  await shot(dir, "01-helper", hid, s.repo)
  await shot(dir, "01-parent", s.id, s.repo)
  save(dir, "01-forms.json", forms)
  save(dir, "01-helper-session.json", helperSession)
  save(dir, "01-parent-session.json", parentSession)
  const log = await json(["vibest", "api", "experimental.session.log", "--session-id", s.id, "--limit", "50"], s.repo)
  save(dir, "01-parent-log.json", log)
  const waitingList = (await listSessions(s.repo)).filter((row) => row.needs === "answer" || row.status === "blocked")
  save(dir, "01-waiting.json", waitingList)

  if (PHASE === "after" && listed.ok) {
    const form = forms[0]
    const field = form.fields[0]
    const choice = field.options[1].value
    await sh(
      [
        "vibest",
        "api",
        "experimental.session.form.reply",
        "--session-id",
        hid,
        "--form-id",
        form.id,
        "--data",
        JSON.stringify({ answer: { [field.key]: choice } }),
      ],
      s.repo,
    )
    await waitNoForm(hid, s.repo, 25000)
    await Bun.sleep(2000)
    await shot(dir, "02-helper-answered", hid, s.repo)
  } else if (asked.ok) {
    const hs = await sessionOf(hid, s.repo)
    const t = hs?.terminal?.id ?? hs?.terminal?.address

    if (t) {
      await keys(t, s.repo, "down")
      await Bun.sleep(300)
      await keys(t, s.repo, "enter")
    }

    await Bun.sleep(3000)
    await shot(dir, "02-helper-terminal", hid, s.repo)
  }

  record({
    phase: PHASE,
    h,
    case: 5,
    helper: hid,
    listed: Array.isArray(forms) ? forms.length : forms,
    helperNeeds: helperSession?.needs ?? helper.needs,
    helperStatus: helperSession?.status ?? helper.status,
    parentNeeds: parentSession?.needs,
    waiting: waitingList.map((row) => ({ id: row.sessionId, needs: row.needs, status: row.status, title: row.title })),
    asked: Boolean(asked.ok),
  })
  await stopSession(hid, s.repo)
  await stopSession(s.id, s.repo)
}

const run = async (h) => {
  const repo = path.join(HOME, "Projects", h, "shop")
  fs.mkdirSync(path.join(OUT, PHASE, h), { recursive: true })

  if (h === "agy") await onboardAgy(repo)
  const cases = PHASE === "before" ? [case1, case5] : [case1, case2, case3, case4, case5]

  for (const fn of cases) {
    try {
      await fn(h)
    } catch (error) {
      record({ phase: PHASE, h, case: fn.name, ok: false, why: String(error?.stack ?? error) })
    }
  }
}

for (const h of process.argv.slice(2)) {
  try {
    await run(h)
  } catch (error) {
    say(h, "FAILED", error?.stack)
  }
}

save(OUT, "results.json", results)

say("END", PHASE)
