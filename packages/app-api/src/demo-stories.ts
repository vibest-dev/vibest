import type { Chat } from "@vibest/schema/chat"
import type { AgentStatus, HarnessModel } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"

import { CART_PICTURE, CHECKS_PICTURE } from "./demo-pictures.ts"
import { type Delivered, type Mutable, type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"

const MINUTE = 60_000

const id = (n: number) => `ses_${String(n).padStart(12, "0")}DemoDemoDemoDe`

export const STORIES = {
  retry: id(21),
  permission: id(22),
  questions: id(23),
  plan: id(24),
  terminal: id(25),
  failed: id(26),
  long: id(27),
  empty: id(28),
  unsupported: id(29),
  markdown: id(30),
  helper: id(31),
  writing: id(32),
}

const MODELS = new Map<string, readonly HarnessModel[]>([
  [
    "claude",
    [
      { modelId: "claude-opus-5-6", name: "Opus 5.6", default: true },
      { modelId: "claude-sonnet-5-6", name: "Sonnet 5.6", default: false },
      { modelId: "claude-haiku-5-5", name: "Haiku 5.5", default: false },
    ],
  ],
  ["grok", [{ modelId: "grok-4.7", name: "Grok 4.7", default: true }]],
  ["agy", [{ modelId: "gemini-3-pro", name: "Gemini 3 Pro", default: true }]],
  [
    "opencode",
    [
      ["google", "Gemini 2.5 Flash"],
      ["google", "Gemini 2.5 Flash-Lite"],
      ["google", "Gemini 2.5 Pro"],
      ["google", "Gemini 3 Flash"],
      ["google", "Gemini 3 Pro"],
      ["openai", "GPT-6.2"],
      ["openai", "GPT-6.2 Mini"],
      ["openai", "GPT-6.3"],
      ["openai", "GPT-6.3 Mini"],
      ["zai", "GLM 5.4"],
      ["zai", "GLM 5.4 Air"],
    ].map(([provider = "", name = ""]) => ({
      provider,
      name,
      modelId: name.toLowerCase().replaceAll(" ", "-"),
      default: name === "GLM 5.4",
    })),
  ],
])

const OTHER_MODELS: readonly HarnessModel[] = [
  { modelId: "glm-5.4", name: "GLM 5.4", default: true, provider: "zai" },
  { modelId: "glm-5.4-air", name: "GLM 5.4 Air", default: false, provider: "zai" },
  { modelId: "gpt-6.3", name: "GPT-6.3", default: false, provider: "openai" },
]

export const modelsOf = (harness: string): readonly HarnessModel[] => MODELS.get(harness) ?? OTHER_MODELS

export const chatOf = (harness: string, tokens = 42_000): Chat.Info => {
  const first = modelsOf(harness).find((each) => each.default)
  const changes = harness === "claude" ? "default" : "session"

  return {
    model: first === undefined ? null : { provider: first.provider ?? null, model: first.modelId },
    effort: "high",
    efforts: harness === "claude" ? ["low", "medium", "high", "max"] : ["low", "medium", "high"],
    context: { tokens, window: 200_000 },
    commands: [
      { name: "compact", description: "Shorten the conversation to free its context" },
      { name: "review", description: "Review the changes of this branch" },
      { name: "init", description: "Write down how this project works" },
    ],
    terminalCommands: ["login", "config", "quit"],
    changes: harness === "grok" || harness === "agy" ? null : changes,
    controls: [],
  }
}

const RETRY_PATCH = `--- a/src/retry.ts
+++ b/src/retry.ts
@@ -12,9 +12,10 @@ export const retry = async (task, options) => {
   for (let attempt = 1; ; attempt += 1) {
     try {
       return await task()
     } catch (error) {
-      if (attempt === options.attempts) throw error
-      await sleep(options.delay * 2 ** attempt)
+      if (attempt >= options.attempts) throw error
+      const wait = Math.min(options.delay * 2 ** attempt, options.longest)
+      await options.clock.sleep(wait)
     }
   }
 }
`

const TEST_PATCH = `--- a/test/retry.test.ts
+++ b/test/retry.test.ts
@@ -3,8 +3,10 @@ import { retry } from "../src/retry.ts"
 
 it("tries again until the task succeeds", async () => {
   const task = failingTwice()
-  await retry(task, { attempts: 5, delay: 50 })
-  expect(Date.now() - started).toBeLessThan(200)
+  const clock = fakeClock()
+  await retry(task, { attempts: 5, delay: 50, longest: 1000, clock })
+  expect(clock.waited).toEqual([100, 200])
   expect(task.calls).toBe(3)
 })
`

const FAILED_RUN = `\u001b[31m✗\u001b[39m tries again until the task succeeds \u001b[2m(231 ms)\u001b[22m

  \u001b[1mAssertionError\u001b[22m: expected 231 to be less than 200
    at test/retry.test.ts:7:37

\u001b[1mTests\u001b[22m  \u001b[31m2 failed\u001b[39m, \u001b[32m18 passed\u001b[39m (20)`

const PASSED_RUN = `\u001b[32m✓\u001b[39m tries again until the task succeeds \u001b[2m(2 ms)\u001b[22m

\u001b[1mTests\u001b[22m  \u001b[32m20 passed\u001b[39m (20)
Duration  1.41 s`

const RETRY_ANSWER = `The test measured real time, so a busy machine made it fail. It now runs on a clock of its own and checks the **two waits** in place of the time that passed.

- \`src/retry.ts\` takes the clock, and never waits longer than \`longest\`
- \`test/retry.test.ts\` checks the waits: 100 ms, then 200 ms

I ran it 20 times and it passed each time.`

const REVIEW = `Two remarks on the change in \`src/retry.ts\`:

1. \`longest\` has no default. Every place that calls \`retry\` must now give one, and three of them do not.
2. The wait starts at twice the delay. The first try again should wait for the delay itself, so the power is \`attempt - 1\`.

The upload queue, the mail sender and the import all use the old form.
Please look at those three as well before you say it is done.
A test with only one attempt would have found the first one.

Everything else is good.`

const LOGS = Array.from(
  { length: 240 },
  (_, n) => `12:04:${String(n % 60).padStart(2, "0")} upload ${n + 1} of 240 sent in ${120 + ((n * 37) % 90)} ms`,
).join("\n")

const PLAN = `# Import the old orders

The old shop has **48,200 orders** in one file. They go into the new tables without stopping the shop.

## Steps

1. Read the file in parts of 500 orders, so that a part can run again by itself
2. Match every customer by e-mail; one without a match becomes a guest
3. Write orders and lines in one transaction for each part
4. Compare the totals for each month, old and new

## What changes

| Table | Change |
| --- | --- |
| \`orders\` | a new column \`imported_from\` |
| \`customers\` | none |

\`\`\`sql
alter table orders add column imported_from text;
\`\`\`

## Not part of this

- Pictures of old products
- Orders that were never paid

> The import can run twice: an order that is already there is left alone.`

const SLOW_PAGE = `The page asks the database **62 times**, once for every picture and once for every size. That is 1.8 of the 2.1 seconds.

What I would change:

1. Read all pictures of a product with one question
2. Keep the sizes with the picture, so that nothing`

const TERMINAL = `  > Bring the build tools up to date.

  ● pnpm outdated

    Package       Current   Latest
    vite          8.1.0     8.2.0
    typescript    6.0.2     6.1.0

  Two tools are behind. I update them one after
  the other.

  ──────────────────────────────────────────────

  Grok Build 0.9.4

  An update is ready: 0.9.4 → 0.10.1

  What is new
    • Plans can be changed before they start
    • Faster search in large projects

  Update now?

  ❯ 1. Yes, update and start again
    2. Later
    3. Skip this version

  Enter to choose · Esc to go back`

const MARKDOWN = `## Three ways to take payments

All three work in your countries. They differ in **price**, in *how much we build* and in who keeps the card.

| | Fee | Refunds |
| :-- | --: | --- |
| Hosted page | 1.4 % | by hand |
| Card field | 1.4 % | through the API |
| Own form | 0.9 % | through the API, with a check of our own |

### What I would do

Start with the **card field**: it looks like our shop and the card never touches our server.

1. Add the field to the checkout
2. Answer the message of the provider
   - \`payment.succeeded\` marks the order as paid
   - \`payment.failed\` keeps the cart
3. Try it with the test cards

\`\`\`ts
export const onPayment = async (event: PaymentEvent) => {
  if (event.type !== "payment.succeeded") return

  await orders.update(event.orderId, { status: "paid", paidAt: event.createdAt, provider: event.provider })
}
\`\`\`

> The hosted page is the fallback: if the field does not load, the button leads there.

- [x] Compared the prices
- [ ] Asked for a test account

---

The prices are from [the list of the provider](https://example.com/prices), read today.`

const said = (messageId: number, text: string, others: Partial<Delivered> = {}): Delivered => ({
  messageId,
  text,
  ...others,
})

const session = (
  sessionId: string,
  title: string,
  harness: string,
  others: Partial<SessionInfo> = {},
): Mutable<SessionInfo> => ({
  environmentId: "",
  sessionId,
  projectId: "",
  parentSessionId: null,
  title,
  agent: "general",
  harness,
  provider: null,
  model: null,
  runtime: "herdr",
  directory: "/work/shop",
  terminal: null,
  to: [],
  task: null,
  execution: null,
  state: "running",
  createdAt: Date.now() - 90 * MINUTE,
  activeAt: Date.now() - 5 * MINUTE,
  ...others,
})

export const storyOf = (
  info: Mutable<SessionInfo>,
  status: AgentStatus,
  others: Partial<Pick<Story, "waiting" | "requests" | "screen" | "writing" | "chat">> = {},
): Story => ({
  info,
  status,
  messages: [],
  turns: [],
  waiting: [],
  requests: [],
  screen: "",
  writing: [],
  chat: chatOf(info.harness),
  ...others,
})

export const tellStories = (
  tell: Storyteller,
  { environmentId, projectId, now }: { environmentId: string; projectId: string; now: number },
): readonly Story[] => {
  const place = { environmentId, projectId }
  const ago = (minutes: number) => now - minutes * MINUTE

  const actor = (sessionId: string, title: string) => ({
    type: "session" as const,
    environmentId,
    sessionId,
    title,
    agent: "general",
  })

  const retry = storyOf(
    session(STORIES.retry, "Fix the retry test", "claude", { ...place, activeAt: ago(1) }),
    "working",
    {
      chat: chatOf("claude", 164_000),
      waiting: [
        said(11, "Then open a pull request for both.", { delivery: "queue" }),
        said(12, "The release notes are ready for your part.", {
          sender: actor(STORIES.markdown, "Compare the payment providers"),
        }),
        said(13, "Also raise the version.", { failed: "the agent ended its turn before it took the message" }),
      ],
    },
  )

  tellTurn(
    retry,
    {
      startedAt: ago(31),
      said: [
        said(1, "The retry test fails about once in ten runs. Find out why and repair it.", {
          files: tell.file("checks.png", "image/png", CHECKS_PICTURE),
        }),
      ],
    },
    [
      tell.think("The failure is not steady, so time or order is part of it. Read the test first."),
      tell.read("src/retry.ts", "export const retry = async (task, options) => {"),
      tell.read("test/retry.test.ts", 'it("tries again until the task succeeds", async () => {'),
      tell.search("retry(", "src/upload/queue.ts\nsrc/mail/send.ts\nsrc/import/orders.ts"),
      tell.say("The test measures real time. I run it often enough to see it fail."),
      tell.fail("pnpm test retry --repeat 20", FAILED_RUN, 1, 38),
      tell.look("node test runner fake timers", "https://nodejs.org/api/test.html"),
      tell.edit("src/retry.ts", RETRY_PATCH),
      tell.edit("test/retry.test.ts", TEST_PATCH),
      tell.run("pnpm test retry --repeat 20", PASSED_RUN, 9),
      tell.say(RETRY_ANSWER),
    ],
  )
  tellTurn(
    retry,
    { startedAt: ago(18), said: [said(2, REVIEW, { sender: actor(STORIES.markdown, "Review the retry change") })] },
    [
      tell.note("The conversation was shortened"),
      tell.search("retry(", "src/upload/queue.ts\nsrc/mail/send.ts\nsrc/import/orders.ts"),
      tell.edit("src/retry.ts", RETRY_PATCH),
      tell.launch("Check the three callers", STORIES.helper, environmentId),
      tell.say("Both are right, and repaired. A helper looks at the three places that use the old form."),
    ],
  )
  tellTurn(
    retry,
    {
      startedAt: ago(9),
      said: [
        said(3, "Check the three callers finished\n\nAll three now use the new form. Nothing else calls it.", {
          sender: { type: "vibest" },
        }),
      ],
    },
    [tell.say("All three callers are done. Nothing is left to do here.")],
  )
  tellTurn(
    retry,
    {
      startedAt: now - 47_000,
      said: [
        said(4, "Good. Now do the same for the upload queue, its log is with this message.", {
          files: [
            ...tell.file("upload.log", "text/plain", "data:text/plain;base64,dXBsb2FkIDEgb2YgMjQw"),
            ...tell.file("cart.png", "image/png", CART_PICTURE),
          ],
        }),
      ],
      runs: true,
    },
    [
      tell.think("Same pattern as before: find where the queue reads the time."),
      tell.read("src/upload/queue.ts", "export const makeQueue = (options) => {"),
      tell.search("Date.now", "src/upload/queue.ts:41"),
      tell.say("The queue reads the time in one place. I repeat its test first, to see it fail."),
      tell.run("tail -n 240 upload.log", LOGS, 1),
      tell.running("pnpm test upload --repeat 20"),
    ],
  )

  const permission = storyOf(
    session(STORIES.permission, "Publish the package", "claude", { ...place, needs: "answer", activeAt: ago(3) }),
    "blocked",
    {
      requests: [
        {
          requestId: "publish",
          asked: {
            type: "permission",
            toolName: "Bash",
            kind: "command",
            title: "Publish version 2.4.0 to the registry",
            detail: 'pnpm publish --filter "@acme/retry" --access public --tag latest',
            facts: ["Runs outside the sandbox"],
            options: [
              { optionId: "allow", label: "Yes", effect: "allow" },
              {
                optionId: "allow_always",
                label: "Yes, and don't ask again for pnpm publish in /work/shop",
                effect: "allow_always",
              },
              { optionId: "deny", label: "No", effect: "deny" },
            ],
          },
        },
        {
          requestId: "edit",
          subagent: "reviewer",
          asked: {
            type: "permission",
            toolName: "Edit",
            kind: "edit",
            title: "src/retry.ts",
            detail: RETRY_PATCH,
            facts: [],
            options: [
              { optionId: "allow", label: "Yes", effect: "allow" },
              { optionId: "allow_edits", label: "Yes, and accept edits", effect: "allow_always" },
              { optionId: "deny", label: "No", effect: "deny" },
            ],
          },
        },
      ],
    },
  )

  tellTurn(permission, { startedAt: ago(4), said: [said(1, "Publish the retry package as 2.4.0.")], runs: true }, [
    tell.run("pnpm check", "Tasks: 214 successful, 214 total", 41),
    tell.edit(
      "package.json",
      '--- a/package.json\n+++ b/package.json\n@@ -1,4 +1,4 @@\n {\n   "name": "@acme/retry",\n-  "version": "2.3.1",\n+  "version": "2.4.0",\n   "type": "module",',
    ),
    tell.say("Everything passes and the version is 2.4.0. The last step puts it on the registry."),
    tell.running('pnpm publish --filter "@acme/retry" --access public --tag latest'),
  ])

  const questions = storyOf(
    session(STORIES.questions, "Choose the storage", "opencode", { ...place, needs: "answer", activeAt: ago(6) }),
    "blocked",
    {
      requests: [
        {
          requestId: "storage",
          asked: {
            type: "question",
            questions: [
              {
                question: "Where should the pictures of the products live?",
                header: "Storage",
                multiple: false,
                options: [
                  { label: "On our server", description: "No new account. The disk fills up in about a year." },
                  { label: "In an object store", description: "About 4 € a month, and copies in two places." },
                  { label: "In the database", description: "One backup for everything, but slower pages." },
                ],
              },
              {
                question: "Which sizes should I make of every picture?",
                header: "Sizes",
                multiple: true,
                options: [
                  { label: "Small, for lists" },
                  { label: "Medium, for the product page" },
                  { label: "Large, to zoom in" },
                ],
              },
            ],
          },
        },
      ],
    },
  )

  tellTurn(
    questions,
    { startedAt: ago(7), said: [said(1, "Let sellers add pictures to their products.")], runs: true },
    [
      tell.read("src/products/product.ts", "export interface Product {"),
      tell.search("upload", "src/upload/queue.ts"),
      tell.say("The upload is there already. Two things are yours to decide before I go on."),
    ],
  )

  const plan = storyOf(
    session(STORIES.plan, "Plan the import", "claude", { ...place, needs: "answer", activeAt: ago(8) }),
    "blocked",
    {
      requests: [
        {
          requestId: "plan",
          asked: {
            type: "plan",
            plan: PLAN,
            facts: ["Also asks to allow Bash: run the import"],
            options: [
              { optionId: "allow_auto", label: "Yes, and go on in Auto", effect: "allow_always" },
              { optionId: "allow", label: "Yes, and ask before edits", effect: "allow" },
              { optionId: "deny", label: "No, keep planning", effect: "deny" },
            ],
          },
        },
      ],
    },
  )

  tellTurn(plan, { startedAt: ago(11), said: [said(1, "Plan the import of the old orders.")], runs: true }, [
    tell.read("data/orders.csv", "id,customer,total"),
    tell.read("src/orders/schema.sql", "create table orders ("),
    tell.say("I know enough to plan it."),
  ])

  const terminal = storyOf(
    session(STORIES.terminal, "Update the tools", "grok", { ...place, needs: "answer", activeAt: ago(10) }),
    "blocked",
    { screen: TERMINAL },
  )

  tellTurn(terminal, { startedAt: ago(12), said: [said(1, "Bring the build tools up to date.")], runs: true }, [
    tell.run("pnpm outdated", "vite  8.3.1  8.3.4\nvitest  5.0.2  5.1.0", 3),
    tell.say("Two tools are behind. I update them one after the other."),
  ])

  const failed = storyOf(
    session(STORIES.failed, "Move the orders", "pi", {
      ...place,
      needs: "look",
      activeAt: ago(14),
      execution: { executionId: 2, outcome: "failed", summary: "The model is overloaded (529)", endedAt: ago(14) },
    }),
    "error",
  )

  tellTurn(
    failed,
    { startedAt: ago(26), said: [said(1, "Move the orders to the new tables.")], outcome: "interrupted" },
    [
      tell.read("src/orders/schema.sql", "create table orders ("),
      tell.run("psql -c 'select count(*) from orders'", "48200", 4),
      tell.running("node scripts/move-orders.ts --all"),
    ],
  )
  tellTurn(
    failed,
    {
      startedAt: ago(16),
      said: [said(2, "Stop: only the paid ones, please.")],
      outcome: "failed",
      failure: "The model is overloaded (529). Pi tried again 5 times.",
    },
    [
      tell.say("Only the paid ones, then. I count them first."),
      tell.fail("node scripts/move-orders.ts --paid --dry", 'Error: relation "orders_new" does not exist', 1, 6),
    ],
  )

  const long = storyOf(session(STORIES.long, "Speed up the checkout", "agy", { ...place, activeAt: ago(22) }), "idle", {
    chat: chatOf("agy", 184_000),
  })

  for (let n = 1; n <= 60; n += 1) {
    const before = 1900 - n * 24

    tellTurn(
      long,
      { startedAt: ago(700 - n * 11), said: [said(n, `Round ${n}: measure the checkout and make it faster.`)] },
      [
        tell.read("src/checkout/page.ts", "export const page = () => {"),
        tell.run("pnpm bench checkout", `checkout ${before} ms`, 20),
        tell.edit("src/checkout/page.ts", RETRY_PATCH),
        tell.run("pnpm bench checkout", `checkout ${before - 24} ms`, 20),
        tell.say(
          `Round ${n} took the checkout from ${before} ms to ${before - 24} ms. ${
            n % 3 === 0
              ? "The largest part left is the list of countries, which every visit loads again. The next round keeps it for a day."
              : "The next round looks at the pictures."
          }`,
        ),
      ],
    )
  }

  const empty = storyOf(session(STORIES.empty, "New agent", "claude", { ...place, activeAt: ago(30) }), "idle", {
    chat: chatOf("claude", 0),
  })

  const unsupported = storyOf(
    session(STORIES.unsupported, "Old conversation", "codex", {
      ...place,
      activeAt: ago(35),
      task: "Tidy the names of the test files.",
    }),
    "idle",
  )

  unsupported.messages.push({
    id: "unsupported",
    role: "assistant",
    metadata: { harness: "codex" },
    parts: [Transcript.notice("unsupported", "Vibest cannot read the conversations of codex")],
  })

  const markdown = storyOf(
    session(STORIES.markdown, "Compare the payment providers", "opencode", {
      ...place,
      needs: "look",
      activeAt: ago(18),
      execution: { executionId: 1, outcome: "completed", summary: "Start with the card field", endedAt: ago(18) },
    }),
    "idle",
  )

  tellTurn(
    markdown,
    { startedAt: ago(21), said: [said(1, "Which provider should take our payments? Compare price and work.")] },
    [
      tell.look("payment providers fees europe", "https://example.com/prices"),
      tell.use("mcp__notes__read_page", "notes: read page", "Payments, first ideas"),
      tell.say(MARKDOWN, 8),
    ],
  )

  const helper = storyOf(
    session(STORIES.helper, "Check the three callers", "claude", {
      ...place,
      parentSessionId: STORIES.retry,
      state: "archived",
      activeAt: ago(10),
    }),
    "idle",
  )

  tellTurn(
    helper,
    {
      startedAt: ago(17),
      said: [
        said(1, "Three files call retry in its old form. Bring them to the new one and run their tests.", {
          sender: actor(STORIES.retry, "Fix the retry test"),
        }),
      ],
    },
    [
      tell.edit("src/mail/send.ts", RETRY_PATCH.replaceAll("src/retry.ts", "src/mail/send.ts")),
      tell.run("pnpm test upload mail import", PASSED_RUN, 14),
      tell.say("All three now use the new form. Nothing else calls it."),
    ],
  )

  const writing = storyOf(
    session(STORIES.writing, "Explain the slow page", "pi", { ...place, activeAt: ago(0) }),
    "working",
    { writing: [{ type: "text", text: SLOW_PAGE }] },
  )

  tellTurn(writing, { startedAt: now - 23_000, said: [said(1, "Why is the page of a product so slow?")], runs: true }, [
    tell.think("Measure before guessing."),
    tell.run("pnpm bench product", "product 2140 ms, 1804 ms of it in 62 queries", 9),
    tell.read("src/products/page.ts", "export const page = async (id) => {"),
  ])

  return [writing, retry, permission, questions, plan, terminal, failed, markdown, long, empty, unsupported, helper]
}
