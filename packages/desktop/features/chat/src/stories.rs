//! Conversations with made-up messages, for `--scene`. Their times are so long ago as they are when somebody looks.

use std::collections::HashMap;
use std::sync::Arc;

use rune::{Cx, El, Image, ImageCache, col, el, row};
use rune_kit::KitCx as _;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use vibest_api::types::{SessionInboxItem, SessionMessagePart};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::agent_tree::Helpers;
use vibest_state::asked::Ask;
use vibest_state::chat::{Chat, Doing, Which};
use vibest_state::identity::{Field, RowId};
use vibest_state::live::Writing;
use vibest_state::model::AgentStatus;
use vibest_ui::parts::pill;
use vibest_ui::stories::{Story, show};
use vibest_ui::style::{BORDER_LINE, EDGE, SPACING_3};
use vibest_ui::theme::Palette;

use crate::conversation::{CHATS, Page, view};
use crate::progress;
use crate::request::put;
use crate::waiting;

const MACHINE: &str = "00000000-0000-4000-8000-000000000001";
/// Sessions of the fixture that the stories are played with.
const SHOWN: &str = "ses_000000000020FixtureFixture";
const WORKS: &str = "ses_000000000016FixtureFixture";
const DONE: &str = "ses_00000000002aFixtureFixture";
/// The session of crates/state/fixtures/chat.json, for the scripts.
const EXAMPLE: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";

#[expect(clippy::expect_used, reason = "what vibestd would not send is a fault of the story")]
fn sent<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).expect("made-up state as vibestd sends it")
}

/// So many seconds ago.
fn ago(seconds: i64) -> i64 {
    now() - seconds * 1000
}

fn message(id: &str, role: &str, turn: i64, seconds: i64, parts: Value) -> Value {
    let metadata = json!({ "harness": "claude", "time": ago(seconds), "executionId": turn });
    json!({ "id": id, "role": role, "metadata": metadata, "parts": parts })
}

/// A message that came through Vibest.
fn given(id: i64, turn: i64, seconds: i64, text: &str, sender: Value) -> Value {
    let given = json!({ "messageId": id, "text": text, "sender": sender });
    let mut message = message(&id.to_string(), "user", turn, seconds, json!([]));
    message["metadata"]["delivered"] = json!([given]);
    message
}

fn person() -> Value {
    json!({ "type": "user" })
}

fn agent(session: &str, title: &str) -> Value {
    json!({ "type": "session", "environmentId": MACHINE, "sessionId": session, "title": title })
}

fn says(text: &str) -> Value {
    json!({ "type": "text", "text": text })
}

/// A step that was done: its kind and title, how many seconds ago it began, and how long it took.
fn step(id: &str, kind: &str, title: &str, (seconds, took): (i64, i64)) -> Value {
    let facts = json!({ "ref": id, "size": 1, "title": title, "kind": kind,
        "startedAt": ago(seconds), "endedAt": ago(seconds - took) });
    json!({ "type": "dynamic-tool", "toolName": "Tool", "toolCallId": id, "state": "output-available",
        "input": null, "output": null, "callProviderMetadata": { "vibest": facts } })
}

/// The same step as one that Claude Code has for the person, with its own data.
fn own(mut step: Value, tool: &str, input: Value, output: Value) -> Value {
    (step["toolName"], step["input"], step["output"]) = (json!(tool), input, output);
    step
}

/// A list of to-dos that Claude Code wrote.
fn todos(id: &str, at: (i64, i64)) -> Value {
    let todos = json!([
        { "content": "Find the wait", "status": "completed", "activeForm": "Finding the wait" },
        { "content": "Cover a wait of zero", "status": "in_progress", "activeForm": "Covering a wait of zero" },
        { "content": "Open a pull request", "status": "pending", "activeForm": "Opening a pull request" },
    ]);
    let (input, output) = (json!({ "todos": todos }), json!({ "newTodos": todos }));
    own(step(id, "other", "TodoWrite", at), "TodoWrite", input, output)
}

fn running(mut step: Value) -> Value {
    step["state"] = json!("input-available");
    let step_facts = step["callProviderMetadata"]["vibest"].as_object_mut();
    step_facts.map(|facts| facts.remove("endedAt"));
    step.as_object_mut().map(|step| step.remove("output"));
    step
}

fn failed(mut step: Value, exit_code: i64, why: &str) -> Value {
    step["state"] = json!("output-error");
    step["errorText"] = json!(why);
    step["callProviderMetadata"]["vibest"]["exitCode"] = json!(exit_code);
    step.as_object_mut().map(|step| step.remove("output"));
    step
}

/// How a turn ended, which vibestd says after its messages.
fn end(turn: i64, from: i64, to: i64, outcome: &str) -> Value {
    let data = json!({ "outcome": outcome, "allocatedAt": ago(from), "endedAt": ago(to), "files": [],
        "commands": { "total": 0, "failed": 0 } });
    let parts = json!([{ "type": "data-vibest-idle", "data": data }]);
    message(&format!("idle:{turn}"), "system", turn, to, parts)
}

/// The same with what else there is to say of it.
fn end_with(mut end: Value, what: &str, value: Value) -> Value {
    end["parts"][0]["data"][what] = value;
    end
}

fn pane() -> RowId {
    RowId::session(MACHINE, SHOWN)
}

fn drawn(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let size = cx.window_size();
    view(app, cx, &pane(), size)
}

/// `ends` are of the turns that are over.
fn chat(messages: Value, ends: Value) -> Chat {
    let mut all: Vec<Value> = [messages, ends].into_iter().flat_map(sent::<Vec<Value>>).collect();
    all.sort_by_key(|message| message["metadata"]["executionId"].as_i64());
    all.reverse();
    let page = json!({ "data": all, "cursor": { "previous": null, "next": null } });
    let mut chat = Chat::default();
    chat.take(&Which::Newest, sent(page));
    chat
}

/// Shows a conversation, with these lines open and these whole steps read.
fn play(app: &mut App, chat: &Chat, status: AgentStatus, open: &[&str], parts: Value) {
    play_live(app, chat, &[], chat.doing(status, Some(&[])), open, parts);
}

/// The same with what the agent is writing.
fn play_live(app: &mut App, chat: &Chat, live: &[Writing], doing: Option<Doing>, open: &[&str], parts: Value) {
    let mut page = Page::default();
    page.open.extend(open.iter().map(|key| key.to_string()));
    page.lay(chat, live, doing, pane().session_ids().map(|(_, id)| id));
    let parts: HashMap<String, SessionMessagePart> = sent(parts);
    let parts: HashMap<_, _> = parts.into_iter().map(|(name, part)| (name, Arc::new(part))).collect();
    page.unread_parts();
    page.take_parts(|part| parts.get(part));
    app[&CHATS].pages.insert(pane(), page);
    show(app, drawn);
}

/// Claude works: a turn that is over, and one that goes on for a while.
fn works(app: &mut App) {
    let messages = json!([
        given(1, 1, 400, "The retry test fails. Fix it.", person()),
        message(
            "a",
            "assistant",
            1,
            390,
            json!([
                step("a1", "command", "pnpm test retry", (390, 5)),
                says("Fixed: the wait was in **seconds**, not in milliseconds."),
            ])
        ),
        given(
            2,
            2,
            73,
            "Please also cover a wait of zero.\nIt fails on Linux.",
            agent(DONE, "Check the retry")
        ),
        message(
            "b",
            "assistant",
            2,
            70,
            json!([
                says("I look at what the test does with a wait of zero."),
                todos("b0", (65, 0)),
                step("b1", "read", "test/retry.test.ts", (60, 0)),
                step("b2", "search", "setTimeout\\(", (55, 1)),
                step("b3", "read", "src/retry.ts", (50, 0)),
                step("b4", "agent", "Look for other waits", (45, 1)),
                { "type": "data-vibest-session", "data": { "sessionId": WORKS, "environmentId": MACHINE, "title": "Look for other waits" } },
                running(step("b5", "command", "pnpm test retry --platform linux", (12, 0))),
            ])
        ),
    ]);
    let files = json!([{ "path": "src/retry.ts", "added": 1, "removed": 1 }]);
    let first = end_with(end(1, 400, 380, "completed"), "files", files);
    let first = end_with(first, "commands", json!({ "total": 1, "failed": 0 }));
    play(
        app,
        &chat(messages, json!([first])),
        AgentStatus::Working,
        &[],
        json!({}),
    );
}

const ANSWER: &str = r#"The wait was in **seconds**, not in milliseconds, so the second try came at once.

## What I changed

1. `wait()` takes milliseconds everywhere now.
2. The test covers a wait of zero, as [the issue](https://example.com/42) asks. See [src/retry.ts](src/retry.ts:8).

```ts
export async function retry<T>(run: () => Promise<T>, tries = 3): Promise<T> {
  for (let at = 1; ; at++) {
    try { return await run() } catch (error) { if (at === tries) throw error }
    await wait(2000 * at) // two seconds more each time, which is what the service asks of its callers
  }
}
```

| Case | Before | Now |
| --- | --- | --- |
| Wait of zero | failed on Linux | passes |
| Three tries | 0 s | 6 s |

> The service itself was not touched."#;

fn answered(app: &mut App) {
    let messages = json!([
        given(1, 1, 400, "The retry test fails. Fix it.", person()),
        message(
            "a",
            "assistant",
            1,
            390,
            json!([step("a1", "command", "pnpm test", (390, 5)), says(ANSWER)])
        ),
    ]);
    let files = json!([{ "path": "a", "added": 40, "removed": 6 }, { "path": "b", "added": 8, "removed": 0 }]);
    let end = end_with(end(1, 400, 148, "completed"), "files", files);
    let end = end_with(end, "commands", json!({ "total": 5, "failed": 1 }));
    play(app, &chat(messages, json!([end])), AgentStatus::Idle, &[], json!({}));
}

/// What a turn did, with a question and a list of to-dos open.
fn steps(app: &mut App) {
    let test = failed(step("a2", "command", "pnpm test retry", (390, 5)), 1, "");
    let edit = step("a5", "edit", "packages/core/src/retry.ts", (360, 0));
    let asked = json!([
        { "question": "How long should it wait?", "options": [{ "label": "One second" }, { "label": "Two seconds" }] },
        { "question": "Should it say so?", "options": [{ "label": "Yes" }, { "label": "No" }] },
    ]);
    let question = own(
        step("a6", "other", "AskUserQuestion", (350, 4)),
        "AskUserQuestion",
        json!({ "questions": asked }),
        json!({ "questions": asked, "answers": { "How long should it wait?": "Two seconds" } }),
    );
    let plan = |input: Value, output: Value| {
        own(
            step("a8", "other", "ExitPlanMode", (346, 1)),
            "ExitPlanMode",
            input,
            output,
        )
    };
    let messages = json!([
        given(1, 1, 400, "The retry test fails. Fix it.", person()),
        message(
            "a",
            "assistant",
            1,
            390,
            json!([
                { "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "a0", "size": 1 } } },
                says("I run the test first."),
                test,
                step("a3", "read", "packages/core/src/retry.ts", (380, 0)),
                step("a4", "web", "https://example.com/retry", (370, 2)),
                edit,
                { "type": "data-vibest-edit", "data": { "toolCallId": "a5", "path": "src/retry.ts", "added": 1, "removed": 1 } },
                question,
                plan(Value::Null, Value::Null),
                todos("a7", (345, 0)),
                says("Fixed."),
            ])
        ),
    ]);
    let steps = "# Wait in milliseconds\n\n1. Change `wait()` in **retry.ts**\n2. Cover a wait of zero";
    let parts = json!({ "a8": plan(json!({ "plan": steps }), json!({ "plan": steps })) });
    let ends = json!([end(1, 400, 340, "completed")]);
    let open = ["turn-1/worked", "a6", "a7", "a8"];
    play(app, &chat(messages, ends), AgentStatus::Idle, &open, parts);
}

/// Turns that ended badly, and what is no turn.
fn ended(app: &mut App) {
    let notice = json!({ "type": "data-vibest-notice", "data": { "kind": "compacted", "text": "The conversation was compacted" } });
    let messages = json!([
        given(1, 1, 7400, "Run every check.", person()),
        message("a", "assistant", 1, 7390, json!([says("I start with the types.")])),
        given(2, 2, 7000, "Go on.", person()),
        message(
            "b",
            "assistant",
            2,
            6990,
            json!([
                failed(step("b1", "command", "pnpm check", (6990, 40)), 2, ""),
                running(step("b2", "command", "pnpm test", (6950, 0))),
            ])
        ),
        message("c", "assistant", 2, 6900, json!([notice])),
        given(
            3,
            3,
            600,
            "CI finished on #1420: 2 checks failed.\n- hosted-e2e-linux-1\n- rune",
            json!({ "type": "vibest" })
        ),
        message(
            "d",
            "assistant",
            3,
            590,
            json!([says("I look at the two that failed.")])
        ),
    ]);
    let why = json!({ "message": "API Error: 529 Overloaded. The service is busy; try again in a moment." });
    let ends = json!([
        end_with(end(1, 7400, 7352, "failed"), "error", why),
        end(2, 7000, 6900, "interrupted"),
        end(3, 600, 580, "completed")
    ]);
    let open = ["turn-2/worked", "message-3"];
    play(app, &chat(messages, ends), AgentStatus::Idle, &open, json!({}));
}

/// Commands of the harness that left no message: the one that failed says why, the one that went well says nothing.
fn only_ends(app: &mut App) {
    let messages = json!([
        given(1, 1, 400, "The retry test fails. Fix it.", person()),
        message(
            "a",
            "assistant",
            1,
            390,
            json!([says("Fixed: the wait was in seconds.")])
        ),
        given(2, 4, 100, "Then push it.", person()),
        message("b", "assistant", 4, 90, json!([says("Pushed.")])),
    ]);
    let why = json!({ "message": "Nothing to compact (session too small)" });
    let ends = json!([
        end(1, 400, 380, "completed"),
        end_with(end(2, 300, 299, "failed"), "error", why),
        end(3, 200, 195, "completed"),
        end(4, 100, 80, "completed"),
    ]);
    play(app, &chat(messages, ends), AgentStatus::Idle, &[], json!({}));
}

/// A picture that is not read yet.
fn file(name: &str) -> Value {
    json!({ "type": "file", "mediaType": "image/svg+xml", "filename": name, "url": "",
        "providerMetadata": { "vibest": { "ref": name, "size": 1 } } })
}

/// Pictures and files of the person and of the agent, as they stand before the pictures are read.
fn files(app: &mut App) {
    let mut table = file("sales.csv");
    table["mediaType"] = json!("text/csv");
    let mut asked = given(1, 1, 400, "Make the mark on the wide one as on the high one.", person());
    asked["metadata"]["delivered"][0]["files"] = json!([file("wide.svg"), file("high.svg"), table.clone()]);
    let mut alone = given(2, 2, 200, "", person());
    alone["metadata"]["delivered"][0]["files"] = json!([file("page.svg")]);
    let messages = json!([
        asked,
        message(
            "a",
            "assistant",
            1,
            390,
            json!([says("Both have it now."), file("both.svg"), table])
        ),
        alone,
        message("b", "assistant", 2, 190, json!([says("I see nothing wrong in it.")])),
    ]);
    let ends = json!([end(1, 400, 380, "completed"), end(2, 200, 180, "completed")]);
    play(app, &chat(messages, ends), AgentStatus::Idle, &[], json!({}));
}

/// A made-up picture, a wide or a high one.
fn drawing(at: usize) -> Option<Image> {
    let (wide, high) = if at % 4 == 2 { (300, 600) } else { (640, 400) };
    let ink = ["#4a7", "#d64", "#47a", "#a74", "#749"][at % 5];
    let (across, x, y) = (wide - 80, wide / 2, high / 2 + 40);
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{wide}" height="{high}">
        <rect width="{wide}" height="{high}" fill="{ink}"/><circle cx="{x}" cy="{y}" r="70" fill="#fff"/>
        <rect x="40" y="40" width="{across}" height="60" fill="#fff"/></svg>"##
    );
    let cache = ImageCache::new(Arc::new(|| {}));
    let image = cache.load(svg.into_bytes());
    image.wait().is_ok().then_some(image)
}

/// What waits for the agent, and how many of it are the person's: nothing, one, three, and twenty, which are open on the
/// right.
fn waits(app: &mut App) {
    const EACH: [(i64, i64, bool); 5] = [
        (0, 0, false),
        (1, 1, false),
        (3, 1, false),
        (20, 4, false),
        (20, 4, true),
    ];
    show(app, |_, cx, over| {
        let size = cx.window_size();
        let mut items: Vec<El> = EACH
            .into_iter()
            .enumerate()
            .map(|(at, (many, own, is_open))| {
                let waiting: Vec<SessionInboxItem> = sent(
                    (0..many)
                        .map(|id| {
                            let (sender, words) = match (id < own, id % 3) {
                                (true, _) => (person(), "Then open a pull request."),
                                (_, 0) => (
                                    json!({ "type": "vibest" }),
                                    "ses_000000000016FixtureFixture (Look for other waits) (pi) has finished",
                                ),
                                (_, 1) => (
                                    agent(WORKS, "Look for other waits"),
                                    "There are two more, both in the checkout.",
                                ),
                                _ => (
                                    agent(DONE, "Check the retry on Linux and on Windows"),
                                    "It passes on both now.",
                                ),
                            };
                            json!({ "id": id, "type": "user", "payload": { "text": words, "files": [] },
                                "delivery": "queue", "sender": sender, "time": { "created": ago(60) } })
                        })
                        .collect(),
                );
                let row_id = RowId::session(MACHINE, &at.to_string());
                waiting::story_block(&row_id, &waiting, is_open, cx, over)
            })
            .collect();
        let opened = items.pop();
        let all = row()
            .gap(SPACING_3)
            .items_start()
            .child(col().gap(SPACING_3).children(items))
            .children(opened);
        el().size(size.0, size.1).child(all.padding(SPACING_3))
    });
}

/// The row of pills over the field at four widths: all full, to-do name cut, agents short, and messages short too.
fn progress_line(app: &mut App) {
    works(app);
    show(app, |app, cx, _| {
        let (k, size) = (cx.kit(), cx.window_size());
        let p = k.ext::<Palette>();
        let todo = app[&CHATS].pages.get(&pane()).and_then(|page| page.todo.as_ref());
        let agents = Helpers {
            total: 3,
            words: "3 agents · 2 working".into(),
            need: Some("1 needs you".into()),
        };
        let waiting = progress::Waiting {
            count: 18,
            is_open: false,
        };
        let each = [760.0_f32, 640.0, 420.0, 260.0, 183.0].map(|width| {
            let row_id = RowId::session(MACHINE, &width.to_string());
            let row = progress::line(&row_id, Some(agents.clone()), todo, Some(waiting), width, &k);
            col()
                .key(format!("frame-{width}"))
                .w(width)
                .border(BORDER_LINE, p.border)
                .children(row)
        });
        el().size(size.0, size.1)
            .child(col().gap(SPACING_3).children(each).padding(SPACING_3))
    });
}

/// Turns that are folded, with one, three and twenty pictures in their steps.
fn pictures(app: &mut App) {
    let turns = [(1, 1), (2, 3), (3, 20)];
    let name = |many: usize, at: usize| format!("{many}-{at}.svg");
    let messages = turns.into_iter().flat_map(|(turn, many)| {
        let looks = (0..many).flat_map(|at| {
            let name = name(many, at);
            let look = step(&format!("look-{name}"), "read", &format!("shots/{name}"), (390, 1));
            [look, file(&name)]
        });
        let words = says("The mark stands in the middle on each of them.");
        let parts: Vec<Value> = looks.chain([words]).collect();
        let asked = given(turn, turn, 400, "Look at how the page is now.", person());
        [
            asked,
            message(&format!("a{turn}"), "assistant", turn, 390, json!(parts)),
        ]
    });
    let messages: Vec<Value> = messages.collect();
    let ends = turns.map(|(turn, _)| end(turn, 400, 280, "completed"));
    let chat = chat(json!(messages), json!(ends));
    play(app, &chat, AgentStatus::Idle, &[], json!({}));
    if let Some(page) = app[&CHATS].pages.get_mut(&pane()) {
        let pictures = turns
            .into_iter()
            .flat_map(|(_, many)| (0..many).map(move |at| (many, at)));
        page.pictures = pictures.map(|(many, at)| (name(many, at), drawing(at))).collect();
    }
}

/// The agent thinks and writes: its words end in the middle of a block of code. Before that the person
/// ran a command themselves.
fn writes(app: &mut App) {
    let status = step("s1", "command", "git status", (90, 0));
    let messages = json!([
        message("a", "user", 1, 90, json!([says("!git status"), status])),
        given(2, 2, 20, "Why does the retry test fail?", person()),
    ]);
    let writing = |id, is_thought, text: &str| Writing {
        id,
        is_thought,
        text: text.into(),
        extends: None,
    };
    let live = [
        writing(1, true, "The test waits for two seconds. The code may count in **milli"),
        writing(
            2,
            false,
            "The wait is in **seconds**, not in milliseconds:\n\n```ts\nawait wait(2",
        ),
        writing(3, true, "Is it the only one?"),
    ];
    let ends = json!([end(1, 90, 90, "completed")]);
    let chat = chat(messages, ends);
    let works = chat.doing(AgentStatus::Working, None);
    play_live(app, &chat, &live, works, &[], json!({}));
}

/// Messages too long to stand in the conversation as they are.
fn messages(app: &mut App) {
    let lines = (1..=20).map(|at| format!("{at}. A thing that the page has to do, in a few words."));
    let lines = lines.collect::<Vec<_>>().join("\n");
    let report = "Done. The three checks pass on Linux and on macOS, and I looked at every picture.\n\n".repeat(6);
    let messages = json!([
        given(1, 1, 400, "Short.", person()),
        given(2, 1, 300, &lines, person()),
        given(
            3,
            1,
            200,
            &report,
            agent(DONE, "Check every picture of the chat, in light and in dark")
        ),
        given(
            4,
            1,
            100,
            "Seen.",
            agent("ses_0000000000ffFixtureFixture", "A session that is gone")
        ),
    ]);
    play(app, &chat(messages, json!([])), AgentStatus::Blocked, &[], json!({}));
}

/// A path that is longer than a line, in what the person wrote and in a command.
fn path(app: &mut App) {
    let path =
        "/Users/me/shop/src/warehouse/delivery/confirmation/saturday/groups/ExpectedSaturdayDeliveryGroup.test.tsx";
    let read = step(
        "a0",
        "read",
        "src/warehouse/delivery/confirmation/retry.test.ts",
        (64, 2),
    );
    let test = step("a1", "command", &format!("pnpm test {path}"), (60, 5));
    let ask = format!("Why does this one fail?\n{path}");
    let messages = json!([
        given(1, 1, 90, &ask, person()),
        message(
            "a",
            "assistant",
            1,
            60,
            json!([read, test, says("It waits for a day that is over.")])
        ),
    ]);
    let ends = json!([end(1, 90, 50, "completed")]);
    play(
        app,
        &chat(messages, ends),
        AgentStatus::Idle,
        &["turn-1/worked"],
        json!({}),
    );
}

fn long(app: &mut App) {
    let turns = 1..=60;
    let messages = turns.clone().flat_map(|at| {
        let ask = given(at, at, 6000 - at * 60, &format!("Question {at}"), person());
        let answer = says(&format!(
            "Answer {at}, in a line or two that say what there is to know about it."
        ));
        let (id, step) = (
            format!("a{at}"),
            step(&format!("s{at}"), "command", "pnpm check", (6000 - at * 60, 20)),
        );
        [
            ask,
            message(&id, "assistant", at, 5990 - at * 60, json!([step, answer])),
        ]
    });
    let messages = messages.collect();
    let ends = turns.map(|at| end(at, 6000 - at * 60, 5970 - at * 60, "completed"));
    play(app, &chat(messages, ends.collect()), AgentStatus::Idle, &[], json!({}));
}

/// What the agent asks, over a short conversation.
fn asks(app: &mut App, ask: Ask, many: usize) {
    let messages = json!([
        given(1, 1, 42, "The retry test fails. Fix it.", person()),
        message(
            "a",
            "assistant",
            1,
            40,
            json!([says("I need your word for the next step.")])
        ),
    ]);
    let chat = chat(messages, json!([]));
    let waits = chat.doing(AgentStatus::Blocked, Some(std::slice::from_ref(&ask)));
    put(app, &Field::Message { row: pane() }, ask, many);
    play_live(app, &chat, &[], waits, &[], json!({}));
}

fn permission(action: &str, title: &str, detail: &str, facts: &[&str], subagent: Option<&str>) -> Ask {
    let mut asked = json!({ "id": "r1", "action": action, "title": title, "detail": detail, "facts": facts,
        "always": "Yes, and don't ask again for pnpm test commands in this project" });
    if let Some(subagent) = subagent {
        asked["subagent"] = json!(subagent);
    }
    Ask::Permission(sent(asked))
}

/// A form with these questions.
fn form(questions: impl IntoIterator<Item = Value>) -> Ask {
    let fields = questions.into_iter().enumerate().map(|(at, mut field)| {
        field["key"] = json!(format!("q{at}"));
        field
    });
    Ask::Form(sent(
        json!({ "id": "r1", "title": "Questions", "metadata": { "kind": "question" }, "facts": [],
        "fields": fields.collect::<Value>() }),
    ))
}

fn question(header: &str, question: &str, options: &[(&str, &str)], multiple: bool) -> Value {
    let options = options
        .iter()
        .map(|(label, description)| json!({ "value": label, "label": label, "description": description }));
    json!({ "type": if multiple { "multiselect" } else { "string" }, "title": header, "description": question,
        "options": options.collect::<Value>(), "custom": true })
}

const PLAN: &str = "# Wait in milliseconds\n\nThe wait is given in seconds in one place and in milliseconds in the others.\n\n1. Change `wait()` to **milliseconds**.\n2. Change its two callers.\n3. Cover a wait of zero.\n\n```ts\nawait wait(2000)\n```\n";

/// The conversation of the fixture's session, as the store reads it.
fn example(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let pane = RowId::session(MACHINE, EXAMPLE);
    let (width, height) = cx.window_size();
    let page = view(app, cx, &pane, (width, height));
    let read = pill("Read", false).on_press(move |app: &mut App| app[&STORE].show_chat(&pane));
    let read = col().absolute(EDGE, EDGE).child(read.build(&cx.kit()).key("chat-read"));
    el().size(width, height).child(page).child(read)
}

pub const STORIES: &[Story] = &[
    ("chat", |app| show(app, example)),
    ("chat-works", works),
    ("chat-answered", answered),
    ("chat-steps", steps),
    ("chat-ended", ended),
    ("chat-only-ends", only_ends),
    ("chat-messages", messages),
    ("chat-files", files),
    ("chat-pictures", pictures),
    ("chat-pictures-narrow", |app| {
        pictures(app);
        show(app, |app, cx, _| {
            let size = (340.0, cx.window_size().1);
            el().size(size.0, size.1).child(view(app, cx, &pane(), size))
        });
    }),
    ("chat-waits", waits),
    ("chat-progress", progress_line),
    ("chat-writes", writes),
    ("chat-path", path),
    ("chat-long", long),
    ("chat-asks-command", |app| {
        let detail = "pnpm test retry --platform linux && \\\n  pnpm check";
        let facts = ["Runs in /home/me/shop", "Also allows reading outside the project"];
        let run = "Run the retry test on Linux";
        asks(app, permission("command", run, detail, &facts, Some("Explore")), 3);
    }),
    ("chat-asks-edit", |app| {
        let patch = "--- /work/src/retry.ts\n+++ /work/src/retry.ts\n@@ -1,3 +1,3 @@\n   for (let at = 1; ; at++) {\n-    await wait(2)\n+    await wait(2000)\n   }";
        asks(app, permission("edit", "/work/src/retry.ts", patch, &[], None), 1);
    }),
    ("chat-asks-tool", |app| {
        let detail = "{\n  \"repo\": \"shop\",\n  \"title\": \"The retry waits too long\"\n}";
        let ask = permission("mcp__github__create_issue", "github: create issue", detail, &[], None);
        asks(app, ask, 1);
    }),
    ("chat-asks-question", |app| {
        let wait = question(
            "Wait",
            "How long should the client wait before it tries again?",
            &[
                ("Two seconds", "What the service asks of its callers"),
                (
                    "As long as the answer says",
                    "Reads the Retry-After header; two seconds without one",
                ),
            ],
            false,
        );
        let where_ = question(
            "Where",
            "Which calls try again?",
            &[
                ("Reads", ""),
                (
                    "Writes",
                    "Only those the service knows by their number, so that none is done twice. Without a number the client \
                     gives up at once and says so.",
                ),
            ],
            true,
        );
        asks(app, form([wait, where_]), 1);
    }),
    ("chat-asks-choice", |app| {
        let mut one = question(
            "Settings",
            "Overwrite the settings of this project?",
            &[
                ("Yes", ""),
                (
                    "No, keep what is in them, and write into the pull request which of them this project needs, so that \
                     whoever reads it later knows why they differ",
                    "",
                ),
            ],
            false,
        );
        one["custom"] = json!(false);
        asks(app, form([one]), 1);
    }),
    ("chat-asks-words", |app| {
        let name = question("Release", "What is the release called?", &[], false);
        asks(app, form([name]), 1);
    }),
    ("chat-asks-plan", |app| {
        let options = json!([
            { "value": "edits", "label": "Yes, and accept edits" },
            { "value": "yes", "label": "Yes, and ask before each edit" },
            { "value": "no", "label": "No, keep planning" },
        ]);
        let fields = json!([
            { "key": "choice", "type": "string", "required": true, "options": options, "default": "yes" },
            { "key": "message", "type": "string", "when": [{ "key": "choice", "op": "eq", "value": "no" }] },
        ]);
        let form = json!({ "id": "r1", "title": "Plan", "description": PLAN, "metadata": { "kind": "plan" },
            "facts": ["Also allows: run the tests"], "fields": fields });
        asks(app, Ask::Form(sent(form)), 1);
    }),
];
