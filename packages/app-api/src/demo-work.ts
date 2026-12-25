import { DEMO, INFRA, NOTES, type Place, VIBEST, VIBEST_ON_SERVER, WEBSITE } from "./demo-data.ts"
import { storyOf } from "./demo-stories.ts"
import { type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"

const MINUTE = 60_000

const HOUR = 60 * MINUTE

export const demoSession = (
  sessionId: string,
  place: Place,
  title: string,
  more: Partial<SessionInfo> = {},
): SessionInfo => ({
  environmentId: place.environmentId,
  sessionId,
  projectId: place.projectId,
  parentSessionId: null,
  title,
  agent: "general",
  harness: "claude",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: place.directory,
  terminal: null,
  to: [],
  task: null,
  execution: null,
  state: "running",
  needs: null,
  createdAt: Date.now() - 90 * MINUTE,
  activeAt: Date.now(),
  ...more,
})

const ended = (outcome: "completed" | "failed", summary: string, endedAt: number): Partial<SessionInfo> => ({
  activeAt: endedAt,
  execution: { executionId: 1, outcome, summary, endedAt },
})

export const demoWork = (tell: Storyteller, now: number): readonly Story[] => {
  const specWriter = storyOf(
    demoSession(DEMO.specWriter, VIBEST, "Spec writer", {
      model: "claude-opus-5-6",
      needs: "answer",
      activeAt: now - 2 * MINUTE,
    }),
    "idle",
  )

  tellTurn(
    specWriter,
    { startedAt: now - 5 * MINUTE, said: [{ messageId: 1, text: "Write the web UI spec for I-2." }] },
    [tell.say("The spec is in `artifacts/web-ui.md`. I asked you to approve it.")],
  )

  const release = storyOf(
    demoSession(DEMO.release, VIBEST, "Ship 1.4", {
      agent: "vibest",
      model: "claude-fable-5-2",
      task: "Get release 1.4 ready: changes in, checks green, notes written",
      activeAt: now - MINUTE,
    }),
    "working",
  )

  tellTurn(
    release,
    {
      startedAt: now - 25 * MINUTE,
      said: [{ messageId: 1, text: "Get release 1.4 ready: changes in, checks green, notes written." }],
      runs: true,
    },
    [
      tell.launch("Live state", DEMO.runner, VIBEST.environmentId),
      tell.launch("Reviewer", DEMO.reviewer, VIBEST.environmentId),
      tell.say(
        "Two agents work on it: Live state repairs the reconnect, Reviewer reads each change before it goes in.",
      ),
    ],
  )

  const runner = storyOf(
    demoSession(DEMO.runner, VIBEST, "Live state", {
      parentSessionId: DEMO.release,
      harness: "pi",
      task: "Make the live state survive a reconnect",
      activeAt: now - MINUTE,
    }),
    "working",
  )

  tellTurn(
    runner,
    {
      startedAt: now - 4 * MINUTE,
      said: [{ messageId: 1, text: "Make the live state survive a reconnect, then run the tests." }],
      runs: true,
    },
    [
      tell.read("packages/app-api/src/live.ts", "export class LiveStore {"),
      tell.say("Read the live store and the reconnect loop"),
      tell.search("LiveStore", "packages/app-api/src/live.ts"),
      tell.say("Wrote a failing test for a dropped stream"),
      tell.say("Kept the cached state with a stale note"),
      tell.run("pnpm check", "Tasks: 214 successful", 41),
      tell.say("Ran the web and phone tests"),
    ],
  )

  const reviewer = storyOf(
    demoSession(DEMO.reviewer, VIBEST, "Reviewer", {
      parentSessionId: DEMO.release,
      harness: "opencode",
      agent: "review",
      needs: "look",
      ...ended("completed", "Approved with two nits: rename a hook, drop a comment.", now - 12 * MINUTE),
    }),
    "idle",
  )

  tellTurn(reviewer, { startedAt: now - 13 * MINUTE, said: [] }, [
    tell.say("Approved with two nits: rename a hook, drop a comment."),
  ])

  const docs = storyOf(
    demoSession(DEMO.docs, WEBSITE, "Docs", {
      harness: "grok",
      ...ended("completed", "The install page is live.", now - 3 * HOUR),
    }),
    "idle",
  )

  tellTurn(docs, { startedAt: now - 3 * HOUR - MINUTE, said: [] }, [tell.say("The install page is live.")])

  const bench = storyOf(
    demoSession(DEMO.bench, VIBEST_ON_SERVER, "Benchmarks", {
      harness: "opencode",
      task: "Measure how fast the first page opens",
      activeAt: now - 4 * MINUTE,
    }),
    "working",
  )

  tellTurn(
    bench,
    {
      startedAt: now - 6 * MINUTE,
      said: [{ messageId: 1, text: "Measure how fast the first page opens." }],
      runs: true,
    },
    [tell.run("pnpm bench first-page", "first page 184 ms", 30), tell.say("184 ms so far, over ten runs.")],
  )

  const flaky = storyOf(
    demoSession(DEMO.flaky, VIBEST_ON_SERVER, "Flaky test hunt", {
      harness: "agy",
      needs: "look",
      ...ended("failed", "The model provider is over its limit until 18:00.", now - 40 * MINUTE),
    }),
    "idle",
  )

  tellTurn(
    flaky,
    {
      startedAt: now - 42 * MINUTE,
      said: [{ messageId: 1, text: "Find out why the reconnect test fails one time in ten." }],
      outcome: "failed",
      failure: "The model provider is over its limit until 18:00.",
    },
    [],
  )

  const backups = storyOf(
    demoSession(DEMO.backups, INFRA, "Nightly backups", { needs: "answer", activeAt: now - 8 * MINUTE }),
    "idle",
  )

  tellTurn(
    backups,
    { startedAt: now - 11 * MINUTE, said: [{ messageId: 1, text: "Set up nightly backups of the database." }] },
    [tell.say("Everything is ready except the place. I asked you where they should go.")],
  )

  const notesSync = storyOf(
    demoSession(DEMO.notesSync, NOTES, "Sync conflicts", {
      harness: "grok",
      ...ended("completed", "Two notes changed at once now keep both texts.", now - 5 * HOUR),
    }),
    "idle",
  )

  tellTurn(notesSync, { startedAt: now - 5 * HOUR - MINUTE, said: [] }, [
    tell.say("Two notes changed at once now keep both texts."),
  ])

  const flags = storyOf(
    demoSession(DEMO.flags, VIBEST, "Rename the flags", {
      state: "stopped",
      ...ended("completed", "All flags have their new names, and the help says so.", now - 26 * HOUR),
    }),
    "idle",
  )

  tellTurn(
    flags,
    {
      startedAt: now - 26 * HOUR - 4 * MINUTE,
      said: [{ messageId: 1, text: "Give the flags their new names." }],
    },
    [tell.say("All flags have their new names, and the help says so.")],
  )

  return [specWriter, release, runner, reviewer, docs, bench, flaky, backups, notesSync, flags]
}
