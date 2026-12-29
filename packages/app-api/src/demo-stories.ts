import type { Command } from "@vibest/schema/command"
import type { AgentStatus, HarnessModel } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"

import { bytesOf, CART_PICTURE, CHART_PICTURE, CHECKS_PICTURE, PHONE_PICTURE } from "./demo-pictures.ts"
import {
  type Delivered,
  demoId,
  demoSession,
  MINUTE,
  type Mutable,
  type Place,
  type SessionInfo,
  type Story,
  type Storyteller,
  tellTurn,
} from "./demo-story.ts"

const id = (n: number) => demoId("ses", n)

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
  pictures: id(33),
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

const tellsNothing = (harness: string) => harness === "grok" || harness === "agy"

const EFFORTS = ["low", "medium", "high"].map((effort) => ({ id: effort }))

export const modelsOf = (harness: string): readonly HarnessModel[] => {
  const models = MODELS.get(harness) ?? OTHER_MODELS
  const variants = harness === "claude" ? [...EFFORTS, { id: "max" }] : EFFORTS

  return tellsNothing(harness) ? models : models.map((model) => ({ ...model, variants }))
}

export const usualModel = (harness: string): Partial<SessionInfo> => {
  const usual = tellsNothing(harness) ? undefined : modelsOf(harness).find((each) => each.default)

  return usual === undefined ? {} : { provider: usual.provider ?? null, model: usual.modelId, variant: "high" }
}

const command = (name: string, description: string, terminal = false): Command.Info => ({ name, description, terminal })

const COMMANDS = [
  command("compact", "Shorten the conversation to free its context"),
  command("review", "Review the changes of this branch"),
  command("init", "Write down how this project works"),
  command("login", "Sign in to another account", true),
  command("config", "Change the settings", true),
  command("quit", "Leave the program", true),
]

export const commandsOf = (harness: string): readonly Command.Info[] => (tellsNothing(harness) ? [] : COMMANDS)

const FILES = new Map([
  ["artifacts/cart.png", CART_PICTURE],
  ["artifacts/time.png", CHART_PICTURE],
])

export const fileAt = (path: string): Uint8Array | undefined => {
  const picture = FILES.get(path)

  return picture === undefined ? undefined : bytesOf(picture)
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

const CHECKOUT = `The checkout holds on all phones. On the smallest one the total was cut off, and that is repaired.

![The cart on the smallest phone](artifacts/cart.png)

It is faster too: the time to pay for each round, in seconds.

![Time to pay](/work/shop/artifacts/time.png)

The old picture of the shop is still on the web: ![before](https://example.com/before.png)`

const option = (label: string, description?: string) => ({
  value: label,
  label,
  ...(description !== undefined && { description }),
})

const said = (messageId: number, text: string, others: Partial<Delivered> = {}): Delivered => ({
  messageId,
  text,
  ...others,
})

const waits = (
  inboxId: number,
  text: string,
  others: Partial<Story["waiting"][number]> = {},
): Story["waiting"][number] => ({
  id: inboxId,
  type: "user",
  payload: { text, files: [] },
  delivery: "queue",
  sender: { type: "user" },
  time: { created: Date.now() },
  ...others,
})

export const storyOf = (
  info: Mutable<SessionInfo>,
  status: AgentStatus,
  others: Partial<Pick<Story, "waiting" | "permissions" | "forms" | "screen" | "writing" | "usage">> = {},
): Story => ({
  info: { ...info, ...(info.model === null && usualModel(info.harness)) },
  status,
  messages: [],
  turn: { executionId: 0, startedAt: 0, runs: false },
  waiting: [],
  permissions: [],
  forms: [],
  screen: "",
  writing: "",
  usage: tellsNothing(info.harness) ? null : { window: { measured: 42_000, limit: 200_000 } },
  ...others,
})

export const tellStories = (tell: Storyteller, place: Place, now: number): readonly Story[] => {
  const { environmentId } = place
  const ago = (minutes: number) => now - minutes * MINUTE

  const actor = (sessionId: string, title: string) => ({
    type: "session" as const,
    environmentId,
    sessionId,
    title,
    agent: "general",
  })

  const retry = storyOf(demoSession(STORIES.retry, place, "Fix the retry test", { activeAt: ago(1) }), "working", {
    usage: { window: { measured: 164_000, limit: 200_000 } },
    waiting: [
      waits(11, "Then open a pull request for both."),
      waits(12, "The release notes are ready for your part.", {
        delivery: "steer",
        sender: actor(STORIES.markdown, "Compare the payment providers"),
      }),
      waits(13, "Also raise the version.", { failed: "the agent ended its turn before it took the message" }),
      ...["The checks of the upload queue are green.", "The checks of the retry test are green."].map((text, n) =>
        waits(14 + n, text, { sender: { type: "plugin", plugin: "automation" } }),
      ),
      ...["Read the callers", "Compare the logs", "Write the notes", "Look at the timers"].map((title, n) =>
        waits(16 + n, `${STORIES.helper} (${title}) (claude) finished`, { sender: { type: "vibest" } }),
      ),
    ],
  })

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
      tell.think(),
      tell.read("src/retry.ts"),
      tell.read("test/retry.test.ts"),
      tell.search("retry("),
      tell.say("The test measures real time. I run it often enough to see it fail."),
      tell.fail("pnpm test retry --repeat 20", 1, 38),
      tell.look("node test runner fake timers"),
      tell.edit("src/retry.ts", RETRY_PATCH),
      tell.edit("test/retry.test.ts", TEST_PATCH),
      tell.run("pnpm test retry --repeat 20", 9),
      tell.say(RETRY_ANSWER),
    ],
  )
  tellTurn(
    retry,
    { startedAt: ago(18), said: [said(2, REVIEW, { sender: actor(STORIES.markdown, "Review the retry change") })] },
    [
      tell.note("The conversation was compacted"),
      tell.search("retry("),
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
        said(3, `${STORIES.helper} (Check the three callers) (claude) finished\n\nAll three now use the new form.`, {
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
      tell.think(),
      tell.read("src/upload/queue.ts"),
      tell.search("Date.now"),
      tell.say("The queue reads the time in one place. I repeat its test first, to see it fail."),
      tell.run("tail -n 240 upload.log", 1),
      tell.running("pnpm test upload --repeat 20"),
    ],
  )

  const permission = storyOf(
    demoSession(STORIES.permission, place, "Publish the package", {
      needs: "answer",
      activeAt: ago(3),
    }),
    "blocked",
    {
      permissions: [
        {
          id: "per_1",
          action: "command",
          title: "Publish version 2.4.0 to the registry",
          detail: 'pnpm publish --filter "@acme/retry" --access public --tag latest',
          facts: ["Runs outside the sandbox"],
          always: "Yes, and don't ask again for pnpm publish in /work/shop",
        },
        {
          id: "per_2",
          subagent: "reviewer",
          action: "edit",
          title: "src/retry.ts",
          detail: RETRY_PATCH,
          facts: [],
          always: "Yes, and accept edits",
        },
      ],
    },
  )

  tellTurn(permission, { startedAt: ago(4), said: [said(1, "Publish the retry package as 2.4.0.")], runs: true }, [
    tell.run("pnpm check", 41),
    tell.edit(
      "package.json",
      '--- a/package.json\n+++ b/package.json\n@@ -1,4 +1,4 @@\n {\n   "name": "@acme/retry",\n-  "version": "2.3.1",\n+  "version": "2.4.0",\n   "type": "module",',
    ),
    tell.say("Everything passes and the version is 2.4.0. The last step puts it on the registry."),
    tell.running('pnpm publish --filter "@acme/retry" --access public --tag latest'),
  ])

  const questions = storyOf(
    demoSession(STORIES.questions, place, "Choose the storage", {
      harness: "opencode",
      needs: "answer",
      activeAt: ago(6),
    }),
    "blocked",
    {
      forms: [
        {
          id: "frm_1",
          title: "Questions",
          metadata: { kind: "question" },
          facts: [],
          fields: [
            {
              key: "q0",
              type: "string",
              title: "Storage",
              description: "Where should the pictures of the products live?",
              custom: true,
              options: [
                option("On our server", "No new account. The disk fills up in about a year."),
                option("In an object store", "About 4 € a month, and copies in two places."),
                option("In the database", "One backup for everything, but slower pages."),
              ],
            },
            {
              key: "q1",
              type: "multiselect",
              title: "Sizes",
              description: "Which sizes should I make of every picture?",
              custom: true,
              options: [
                option("Small, for lists"),
                option("Medium, for the product page"),
                option("Large, to zoom in"),
              ],
            },
          ],
        },
      ],
    },
  )

  tellTurn(
    questions,
    { startedAt: ago(7), said: [said(1, "Let sellers add pictures to their products.")], runs: true },
    [
      tell.read("src/products/product.ts"),
      tell.search("upload"),
      tell.say("The upload is there already. Two things are yours to decide before I go on."),
    ],
  )

  const plan = storyOf(
    demoSession(STORIES.plan, place, "Plan the import", { needs: "answer", activeAt: ago(8) }),
    "blocked",
    {
      forms: [
        {
          id: "frm_2",
          title: "Plan",
          description: PLAN,
          metadata: { kind: "plan" },
          facts: ["Also asks to allow Bash: run the import"],
          fields: [
            {
              key: "choice",
              type: "string",
              required: true,
              default: "allow",
              options: [
                { value: "allow_auto", label: "Yes, and go on in Auto" },
                { value: "allow", label: "Yes, and ask before edits" },
                { value: "deny", label: "No, keep planning" },
              ],
            },
            { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "deny" }] },
          ],
        },
      ],
    },
  )

  tellTurn(plan, { startedAt: ago(11), said: [said(1, "Plan the import of the old orders.")], runs: true }, [
    tell.read("data/orders.csv"),
    tell.read("src/orders/schema.sql"),
    tell.say("I know enough to plan it."),
  ])

  const terminal = storyOf(
    demoSession(STORIES.terminal, place, "Update the tools", { harness: "grok", needs: "answer", activeAt: ago(10) }),
    "blocked",
    { screen: TERMINAL },
  )

  tellTurn(terminal, { startedAt: ago(12), said: [said(1, "Bring the build tools up to date.")], runs: true }, [
    tell.run("pnpm outdated", 3),
    tell.say("Two tools are behind. I update them one after the other."),
  ])

  const failed = storyOf(
    demoSession(STORIES.failed, place, "Move the orders", {
      harness: "pi",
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
      tell.read("src/orders/schema.sql"),
      tell.run("psql -c 'select count(*) from orders'", 4),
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
      tell.fail("node scripts/move-orders.ts --paid --dry", 1, 6),
    ],
  )

  const long = storyOf(
    demoSession(STORIES.long, place, "Speed up the checkout", { harness: "agy", activeAt: ago(22) }),
    "idle",
  )

  for (let n = 1; n <= 60; n += 1) {
    const before = 1900 - n * 24

    tellTurn(
      long,
      { startedAt: ago(700 - n * 11), said: [said(n, `Round ${n}: measure the checkout and make it faster.`)] },
      [
        tell.read("src/checkout/page.ts"),
        tell.run("pnpm bench checkout", 20),
        tell.edit("src/checkout/page.ts", RETRY_PATCH),
        tell.run("pnpm bench checkout", 20),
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

  const empty = storyOf(demoSession(STORIES.empty, place, "New agent", { activeAt: ago(30) }), "idle", {
    usage: null,
  })

  const unsupported = storyOf(
    demoSession(STORIES.unsupported, place, "Old conversation", {
      harness: "codex",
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
    demoSession(STORIES.markdown, place, "Compare the payment providers", {
      harness: "opencode",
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
      tell.look("payment providers fees europe"),
      tell.use("mcp__notes__read_page", "notes: read page"),
      tell.say(MARKDOWN, 8),
    ],
  )

  const helper = storyOf(
    demoSession(STORIES.helper, place, "Check the three callers", {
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
      tell.run("pnpm test upload mail import", 14),
      tell.say("All three now use the new form. Nothing else calls it."),
    ],
  )

  const writing = storyOf(
    demoSession(STORIES.writing, place, "Explain the slow page", { harness: "pi", activeAt: ago(0) }),
    "working",
    { writing: SLOW_PAGE },
  )

  tellTurn(writing, { startedAt: now - 23_000, said: [said(1, "Why is the page of a product so slow?")], runs: true }, [
    tell.think(),
    tell.read("product-page.png", tell.file("product-page.png", "image/png", CART_PICTURE)),
    tell.run("pnpm bench product", 9),
    tell.read("src/products/page.ts"),
  ])

  const pictures = storyOf(
    demoSession(STORIES.pictures, place, "Check the checkout on every phone", { activeAt: ago(24) }),
    "idle",
  )

  const looksAt = (path: string, picture: string) => tell.read(path, tell.file(path, "image/png", picture))

  tellTurn(pictures, { startedAt: ago(40), said: [said(1, "How does the checkout look on a phone?")] }, [
    tell.run("pnpm shop:start", 6),
    looksAt("cart.png", CART_PICTURE),
    looksAt("small-phone.png", PHONE_PICTURE),
    tell.run("pnpm bench checkout", 9),
    looksAt("time.png", CHART_PICTURE),
    tell.say("Good on most phones. On the smallest one the total is cut off."),
  ])
  tellTurn(
    pictures,
    { startedAt: ago(31), said: [said(2, "Repair that, then look at all ten phones, light and dark.")] },
    [
      tell.edit("src/checkout/page.ts", RETRY_PATCH.replaceAll("src/retry.ts", "src/checkout/page.ts")),
      ...["light", "dark"].flatMap((theme) =>
        Array.from({ length: 10 }, (_, n) =>
          looksAt(`phone-${n + 1}-${theme}.png`, [PHONE_PICTURE, CART_PICTURE, CHART_PICTURE][n % 3]!),
        ),
      ),
      tell.run("pnpm check", 12),
      tell.say(CHECKOUT),
    ],
  )

  return [
    writing,
    retry,
    permission,
    questions,
    plan,
    terminal,
    failed,
    markdown,
    pictures,
    long,
    empty,
    unsupported,
    helper,
  ]
}
