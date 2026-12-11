import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, it } from "@effect/vitest"
import { runVibest, runVibestd, stopRecorded } from "@vibest/testkit/fakes"
import { Effect } from "effect"

import * as Platform from "#platform"

import { alive, endNoted, note, noteChildren, parentPid, reapEndedRuns } from "../../../tools/reap.ts"

const noteIn = (file: string, pid: number | undefined, marker: string) => {
  const saved = process.env.VIBEST_REAP_FILE
  process.env.VIBEST_REAP_FILE = file
  note(pid, marker)

  if (saved === undefined) delete process.env.VIBEST_REAP_FILE
  else process.env.VIBEST_REAP_FILE = saved
}

it("a process name containing ) does not shift the Linux parent pid", () => {
  assert.strictEqual(parentPid("12 (git) S 1 2"), "1")
  assert.strictEqual(parentPid("12 (x) S 1) S 9 2"), "9")
})

it("cleanup of an ended run stops only the processes it recorded: not a reused pid, not a live run's process", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-reap-dir-"))
  const ended = path.join(dir, "vibest-reap-999999999")
  const live = path.join(dir, `vibest-reap-${process.pid}`)
  const sleep = () => childProcess.spawn("sleep", ["60"], { stdio: "ignore" })
  const recorded = sleep()
  const reused = sleep()
  const restarted = sleep()
  const liveOwned = sleep()

  try {
    noteIn(ended, recorded.pid, "sleep 60")
    noteIn(ended, reused.pid, "another-command")
    fs.appendFileSync(ended, `${restarted.pid}\tsleep 60\t\tnot-its-start-time\t\n`)
    noteIn(live, liveOwned.pid, "sleep 60")

    await reapEndedRuns(dir)

    assert.isFalse(alive(recorded.pid!), "the recorded process was not stopped")
    assert.isTrue(alive(reused.pid!), "a pid now running another command was stopped")
    assert.isTrue(alive(restarted.pid!), "a pid started after the record was stopped")
    assert.isTrue(alive(liveOwned.pid!), "a live run's process was stopped")
    assert.isFalse(fs.existsSync(ended))
    assert.isTrue(fs.existsSync(live))
  } finally {
    for (const child of [recorded, reused, restarted, liveOwned]) child.kill("SIGKILL")
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it("cleanup of a run also stops the detached processes whose environment carries its reap file, and no other run's", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-reap-env-"))
  const ours = path.join(dir, "ours")
  const theirs = path.join(dir, "theirs")

  const detached = (file: string) =>
    Number(
      childProcess
        .spawnSync("sh", ["-c", '"$0" -e "setTimeout(() => {}, 60000)" >/dev/null 2>&1 & echo $!', process.execPath], {
          encoding: "utf8",
          env: { ...process.env, VIBEST_REAP_FILE: file },
        })
        .stdout.trim(),
    )

  const left = detached(ours)
  const other = detached(theirs)

  try {
    fs.writeFileSync(ours, "")
    await endNoted(ours)

    assert.isFalse(alive(left), "a detached process carrying this run's reap file was left running")
    assert.isTrue(alive(other), "a process carrying another run's reap file was stopped")
  } finally {
    for (const pid of [left, other]) if (alive(pid)) process.kill(pid, "SIGKILL")
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it("a recorded process's children are noted and ended under a non-English locale", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-reap-locale-"))
  const file = path.join(dir, "reap")
  const savedLocale = process.env.LC_ALL
  const parent = childProcess.spawn("sh", ["-c", "sleep 61 & wait"], { stdio: "ignore" })

  try {
    process.env.LC_ALL = "fr_FR.UTF-8"
    await new Promise((resolve) => setTimeout(resolve, 300))
    fs.writeFileSync(file, "")
    noteIn(file, parent.pid, "sleep 61 & wait")
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\t\n$/, "\tsleep 61\n"))

    noteChildren(file)

    const child = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .find((line) => line.split("\t")[1] === "sleep 61")

    assert.isDefined(child, "the child was not noted")

    await endNoted(file)
    assert.isFalse(alive(Number(child!.split("\t")[0])), "the noted child was left running")
  } finally {
    if (savedLocale === undefined) delete process.env.LC_ALL
    else process.env.LC_ALL = savedLocale

    parent.kill("SIGKILL")
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it("runVibest forwards VIBEST_REAP_FILE and BUN_OPTIONS so spawned children and detached servers are noted and reaped", async ({
  onTestFinished,
}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-reap-forward-"))
  const home = path.join(dir, "home")
  const vibestHome = path.join(dir, "vibest")
  const reapPath = path.join(dir, "reap-file")
  fs.mkdirSync(home, { recursive: true })
  const savedReap = process.env.VIBEST_REAP_FILE
  const savedBunOptions = process.env.BUN_OPTIONS
  const preload = `--preload=${path.resolve(import.meta.dirname, "../../../tools/reap-preload.ts")}`

  onTestFinished(async () => {
    if (savedReap === undefined) delete process.env.VIBEST_REAP_FILE
    else process.env.VIBEST_REAP_FILE = savedReap

    if (savedBunOptions === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = savedBunOptions

    await Effect.runPromise(stopRecorded(path.join(vibestHome, "vibestd.json")).pipe(Effect.provide(Platform.services)))
    await endNoted(reapPath)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  process.env.VIBEST_REAP_FILE = reapPath
  process.env.BUN_OPTIONS = [savedBunOptions, preload].filter(Boolean).join(" ")

  const fgRefused = await Effect.runPromise(
    runVibestd(home, { HOME: home, VIBEST_HOME: vibestHome, VIBEST_SESSION_ID: "ses_reap_test" }).pipe(
      Effect.provide(Platform.services),
    ),
  )

  assert.strictEqual(fgRefused.code, 1)
  assert.include(fgRefused.stderr, "Forbidden")
  const afterCheck = fs.readFileSync(reapPath, "utf8")
  assert.include(afterCheck, "main.ts")

  const serverResult = await Effect.runPromise(
    runVibest(home, { HOME: home, VIBEST_HOME: vibestHome }, ["server", "start"]).pipe(
      Effect.provide(Platform.services),
    ),
  )

  assert.strictEqual(serverResult.code, 0)
  const info = JSON.parse(fs.readFileSync(path.join(vibestHome, "vibestd.json"), "utf8")) as { pid?: number }
  const serverPid = info.pid
  assert.isNumber(serverPid)
  assert.isTrue(alive(serverPid!))
  assert.include(fs.readFileSync(reapPath, "utf8"), `${serverPid}\t`)

  await endNoted(reapPath)
  assert.isFalse(alive(serverPid!))
}, 60_000)
