import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const { WALK_HOME: HOME, WALK_OUT: OUT, WALK_RUN, TMUX_BIN, USER } = process.env
export { HOME, OUT }
export const MAC = process.platform === "darwin"
const SH = MAC ? "/bin/zsh" : "/bin/bash"
// What a terminal gives a person's shell, and nothing of the runner.
export const ENV = { HOME, USER, LOGNAME: USER, SHELL: SH, TERM: "xterm-256color", LANG: MAC ? "en_US.UTF-8" : "C.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", XDG_RUNTIME_DIR: WALK_RUN }

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const clock = () => new Date().toISOString().slice(11, 19)
export const say = (...a) => console.log(clock(), ...a)
export const title = (t) => console.log("\n======== " + t)

let failures = 0
export const check = (what, ok, seen = "") => {
  if (!ok) failures++
  console.log((ok ? "OK    " : "WRONG ") + what + (ok || seen === "" ? "" : "\n      seen: " + String(seen).slice(0, 1500)))
  return ok
}
export const end = () => { title("end, " + failures + " wrong"); process.exitCode = 0 }

// A command typed at a prompt, in a login shell of its own.
export const cmd = (line, { cwd = HOME, show = true, ms = 180000 } = {}) => {
  const from = Date.now()
  const r = spawnSync(SH, ["-lc", line], { cwd, env: ENV, encoding: "utf8", timeout: ms, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 })
  const out = (r.stdout ?? "") + (r.stderr ?? "")
  if (show) console.log(clock() + " $ " + line + "\n" + out.trimEnd().slice(0, 6000) + "\n  [exit " + r.status + ", " + ((Date.now() - from) / 1000).toFixed(1) + " s]")
  return { out, stdout: r.stdout ?? "", stderr: r.stderr ?? "", code: r.status }
}
export const json = (line, options) => {
  const r = cmd(line, { show: false, ...options })
  try { return JSON.parse(r.stdout) } catch { say("no JSON from", line, r.code, r.out.slice(0, 600)); return undefined }
}
export const until = async (what, look, ms = 90000) => {
  const from = Date.now()
  for (;;) {
    const found = await look()
    if (found) { console.log("OK    " + what + " (" + ((Date.now() - from) / 1000).toFixed(1) + " s)"); return found }
    if (Date.now() - from > ms) { check(what + ": not within " + ms / 1000 + " s", false); return undefined }
    await sleep(500)
  }
}

const tmux = (...a) => execFileSync(TMUX_BIN, ["-L", "walk", "-f", path.join(import.meta.dirname, "tmux.conf"), ...a], { env: ENV, encoding: "utf8" })
let pictures = 0
// A terminal window of the person.
export const terminal = (name, cwd, width = 120, height = 36) => {
  tmux("new-session", "-d", "-s", name, "-x", String(width), "-y", String(height), "-c", cwd, SH + " -l")
  const screen = () => { try { return tmux("capture-pane", "-p", "-t", name) } catch { return "(this terminal is gone)" } }
  const key = (...keys) => tmux("send-keys", "-t", name, ...keys)
  const self = {
    screen, key,
    all: () => tmux("capture-pane", "-p", "-J", "-S", "-", "-t", name).trimEnd(),
    paste: (text) => { tmux("set-buffer", text); tmux("paste-buffer", "-p", "-t", name) },
    type: async (text) => { tmux("send-keys", "-t", name, "-l", text); await sleep(400); key("Enter") },
    // The picture goes to a file; its text into the log.
    shot: (label) => {
      const file = path.join(OUT, String(++pictures).padStart(2, "0") + "-" + label)
      const text = screen()
      fs.writeFileSync(file + ".ansi", (() => { try { return tmux("capture-pane", "-ep", "-t", name) } catch { return text } })())
      console.log(clock() + " [picture " + path.basename(file) + "]\n" + text.trimEnd().split("\n").map((l) => "  | " + l).join("\n"))
      return text
    },
    wait: async (what, pattern, ms = 60000) => {
      const from = Date.now()
      while (Date.now() - from < ms) {
        if (pattern.test(screen())) { console.log("OK    " + what + " (" + ((Date.now() - from) / 1000).toFixed(1) + " s)"); return true }
        await sleep(300)
      }
      check(what + ": not within " + ms / 1000 + " s", false)
      self.shot("not-seen")
      return false
    },
    // Answers the questions that come up, each once, until the last thing is on the screen. Every question is a picture.
    through: async (questions, last, ms = 180000) => {
      const from = Date.now(), answered = new Set()
      while (Date.now() - from < ms) {
        const seen = screen()
        const at = questions.findIndex(([pattern], n) => !answered.has(n) && pattern.test(seen))
        if (at >= 0) {
          await sleep(700)
          self.shot("question")
          answered.add(at)
          say("answers", String(questions[at][0]))
          for (const k of questions[at].slice(1).flatMap((a) => (typeof a === "function" ? a(seen) : [a]))) { key(k); await sleep(300) }
          await sleep(1200)
          continue
        }
        if (last.test(seen)) { console.log("OK    ready after " + ((Date.now() - from) / 1000).toFixed(1) + " s"); return true }
        await sleep(300)
      }
      check("came through the questions: not within " + ms / 1000 + " s", false)
      self.shot("stuck")
      return false
    },
    close: () => { try { tmux("kill-session", "-t", name) } catch {} },
  }
  return self
}

export const sessions = (cwd, flags = "") => json("vibest ls " + flags, { cwd })?.data ?? []
export const brief = (s) => [s.sessionId, s.title, s.harness, s.state, s.execution?.outcome ?? "in a turn"].join(" · ")
export const heard = () => { try { return fs.readFileSync(process.env.MODEL_LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((h) => h.said) } catch { return [] } }
export const reply = (id, cwd) => { const r = json("vibest result " + id, { cwd }); return typeof r?.reply === "string" ? r.reply : r?.reply?.text ?? JSON.stringify(r) }

// The number of a program in the list vibest prints.
const choose = (program) => (seen) => [seen.match(new RegExp("(\\d+)\\. " + program + "\\b"))?.[1] ?? "1", "Enter"]
export const READY = { claude: /Claude Code[\s\S]*❯|❯[\s\S]*\? for shortcuts/, pi: /\(local\) local/, grok: /\bLocal\b/, opencode: /\bLocal\b/, agy: /\? for shortcuts/i }

// "vibest" typed in a new project, through every question, to the open program.
export const firstStart = async (window, program, line = "vibest") => {
  await window.type(line)
  const ok = await window.through([
    [/herdr-core[\s\S]*\[Y\/n\]/, "Enter"],
    [/Which coding agent should vibest open/, choose(program)],
    [/Agent for this session/, "Enter"],
    [/No, exit\s+Yes, I trust this folder/, "Down", "Enter"],
  ], READY[program])
  await sleep(2500)
  window.shot(program + "-open")
  return ok
}

// Antigravity asks some things the first time it is opened; then vibest sets up its hooks after a yes.
export const setUpAgy = async (cwd) => {
  const window = terminal("agy", cwd)
  await window.type("agy")
  for (let n = 0; n < 16; n++) {
    await sleep(3500)
    const seen = window.screen()
    if (/\? for shortcuts/i.test(seen)) break
    window.key(/enter Toggle/i.test(seen) ? "Down" : />\s+Previous/.test(seen) ? "Right" : "Enter")
  }
  window.shot("agy-by-itself")
  await window.type("/exit")
  await sleep(2500)
  window.key("C-l")
  await window.type("vibest harness setup agy")
  await window.wait("vibest asks before it changes agy", /\[y\/n\]/i, 20000)
  window.shot("setup-agy-asks")
  await window.type("y")
  await sleep(5000)
  window.shot("setup-agy-done")
  window.close()
}

export const install = (from) => {
  if (from === "0.0.7") return cmd("curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh")
  return cmd("curl -fsSL http://127.0.0.1:8765/releases/latest/download/install.sh | sh -s -- --releases http://127.0.0.1:8765/releases")
}
// The installed 0.0.7 asks this computer for newer releases, as install.sh --releases would have told it.
export const offer = (where = "releases") => fs.writeFileSync(HOME + "/.local/share/vibest/releases", "http://127.0.0.1:8765/" + where + "\n")
export const byTitle = (cwd, title) => sessions(cwd).find((s) => s.title === title)
// An idle agent that vibest restarted has no process until its next message; "vibest ls" shows it only with --stopped.
export const mainOf = (cwd) => sessions(cwd, "--stopped").find((s) => s.parentSessionId === null)
export const settled = (id, cwd, ms = 90000) => until("the turn of " + id.slice(0, 10) + " ended", () => { const s = sessions(cwd, "--stopped").find((s) => s.sessionId === id); return s?.execution?.outcome ? s : undefined }, ms)
// The main agent starts a helper when the person asks for one, in its terminal or (by its id) with vibest send.
export const helper = async (window, cwd, program, title, task) => {
  const wish = "Start a helper on " + program + " called " + title + " and tell it: " + task
  if (typeof window === "string") cmd("vibest send " + window + " -- '" + wish + "'", { cwd })
  else await window.type(wish)
  const found = await until("the helper " + title + " on " + program, () => byTitle(cwd, title))
  if (found) await settled(found.sessionId, cwd)
  return found
}
