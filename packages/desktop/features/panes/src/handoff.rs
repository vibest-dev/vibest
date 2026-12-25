use std::collections::HashMap;

use rune::{Cx, El, Tx, col, el, row, text};
use rune_kit::headless::Dialog;
use rune_kit::{Button, Kit, KitCx as _, popover};
use vibest_api::types::{HarnessModelPage, SessionHandoffInput, UsagePage};
use vibest_api::{Error, Target};
use vibest_client::store::{STORE, pane_of};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::confirm_text::confirm_title;
use vibest_state::handoff::{Destination, Handoff, handoff_reply, interrupts_turn};
use vibest_state::harness::harness_view;
use vibest_state::model::Session;
use vibest_ui::apps::{harness_label, row_of, tile};
use vibest_ui::choose::{Choice, Choices, choose};
use vibest_ui::dialog::confirm;
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::parts::pill;
use vibest_ui::stories::{self, Story};
use vibest_ui::style::{BODY, CHROME_ICON, HEADING, INLINE_GAP, META, RADIUS};
use vibest_ui::theme::Palette;

enum Page {
    Checking(Job<Result<UsagePage, Error>>),
    Programs(UsagePage),
    Models(Destination, Job<Result<HarnessModelPage, Error>>),
}

struct Picker {
    session: Session,
    page: Page,
}

static PICKER: Slot<Option<Picker>> = Slot::new();
static SENDING: Slot<HashMap<String, Job<Reply>>> = Slot::new();

struct Reply {
    title: String,
    result: Result<String, Error>,
}

pub fn register(app: &mut Builder) {
    app.slot(&PICKER)
        .slot(&SENDING)
        .layer(Layer::Dialog, draw)
        .on_poll(poll);
}

pub fn open(app: &mut App, session: &Session) {
    let store = &app[&STORE];
    let client = store.client().clone();
    let to = Target::environment(session.environment_id());
    let job = store.work().start(async move { client.usage_list(&to).await });
    app[&PICKER] = Some(Picker {
        session: session.clone(),
        page: Page::Checking(job),
    });
}

fn close(app: &mut App) {
    app[&PICKER] = None;
}

fn list(app: &mut App, destination: Destination) {
    let Some(picker) = &app[&PICKER] else { return };
    let to = Target::environment(picker.session.environment_id());
    let store = &app[&STORE];
    let client = store.client().clone();
    let harness = destination.harness.clone();
    let job = store
        .work()
        .start(async move { client.harness_models(&to, &harness).await });
    if let Some(picker) = &mut app[&PICKER] {
        picker.page = Page::Models(destination, job);
    }
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let ready = app[&SENDING]
        .iter_mut()
        .find_map(|(key, job)| Some((key.clone(), job.take()?)));
    if let Some((key, reply)) = ready {
        app[&SENDING].remove(&key);
        let message = match reply.result {
            Ok(words) if words.is_empty() => Message::new(Kind::Done, reply.title),
            Ok(words) => Message::new(Kind::Done, reply.title).text(words),
            Err(error) => Message::new(Kind::Failed, reply.title).text(error.message()),
        };
        messages::show(app, message.key(key), tx);
        return true;
    }
    let Some(picker) = &app[&PICKER] else { return false };
    let ready = match &picker.page {
        Page::Checking(job) => job.is_ready(),
        Page::Models(_, job) => job.is_ready(),
        Page::Programs(_) => false,
    };
    if !ready {
        return false;
    }
    let Some(Picker { session, page }) = app[&PICKER].take() else {
        return false;
    };
    match page {
        Page::Checking(mut job) => match job.take() {
            Some(Ok(usage)) => {
                app[&PICKER] = Some(Picker {
                    session,
                    page: Page::Programs(usage),
                })
            }
            Some(Err(error)) => messages::failed(app, "Couldn't check accounts", error.message(), tx),
            None => {}
        },
        Page::Models(destination, mut job) => match job.take() {
            Some(Ok(page)) => models(app, session, destination, page, tx),
            Some(Err(error)) => messages::failed(app, "Couldn't list models", error.message(), tx),
            None => {}
        },
        Page::Programs(_) => {}
    }
    true
}

fn models(app: &mut App, session: Session, destination: Destination, page: HarnessModelPage, tx: &mut Tx) {
    let name = harness_label(&destination.harness);
    if page.data.is_empty()
        && let Some(input) = destination.choice(None)
    {
        return ask(app, &session, name, input);
    }
    let rows: Vec<_> = page
        .data
        .iter()
        .enumerate()
        .filter_map(|(at, model)| {
            let input = destination.choice(Some(model))?;
            let label = match &model.provider {
                Some(provider) => format!("{provider} / {}", model.name),
                None => model.name.clone(),
            };
            let to = format!("{name} · {label}");
            let session = session.clone();
            Some(
                Choice::new(format!("model-{at}"), label, move |app, _| {
                    ask(app, &session, &to, input)
                })
                .words(&model.model_id)
                .here(model.default),
            )
        })
        .collect();
    if rows.is_empty() {
        return messages::failed(app, "No models available", "Sign in to a provider first.", tx);
    }
    choose(
        app,
        Choices {
            own: "handoff-models",
            asks: "Choose a model",
            sections: vec![(format!("Hand off to {name}"), rows)],
        },
    );
}

fn ask(app: &mut App, session: &Session, name: &str, input: SessionHandoffInput) {
    let session = app[&STORE].session_at(&pane_of(session)).unwrap_or(session);
    let title = match session.session.title.as_str() {
        "" => session.id(),
        title => title,
    };
    let question = confirm_title("Hand off", title);
    let mut words = format!("{name} will continue in the same folder with this session’s messages.");
    if interrupts_turn(session) {
        words.push_str(" This will cut off the current turn.");
    }
    let request = Handoff::new(session, input);
    let key = format!("handoff-{}", session.key());
    let progress = format!("Handing off {title} to {name}…");
    let done = format!("Handed off {title} to {name}");
    let failed = format!("Couldn't hand off {title}");
    confirm(app, question, words, "Hand off", move |app, tx| {
        if app[&SENDING].contains_key(&key) {
            return messages::failed(app, failed, "A handoff is already in progress.", tx);
        }
        messages::show(app, Message::new(Kind::Info, progress).key(&key).stays(), tx);
        let store = &app[&STORE];
        let client = store.client().clone();
        let job = store.work().start(async move {
            let result = match request {
                Handoff::Move(to, input) => client
                    .session_launch(&to, &input)
                    .await
                    .map(|ack| ack.routing_summary.unwrap_or_default()),
                Handoff::Helper(to, id, input) => client.session_handoff(&to, &id, &input).await.map(handoff_reply),
            };
            Reply {
                title: if result.is_ok() { done } else { failed },
                result,
            }
        });
        app[&SENDING].insert(key, job);
    });
}

fn program(id: &str, why: Option<&str>, pick: impl Fn(&mut App) + 'static, k: &Kit) -> El {
    let button = Button::new(harness_label(id))
        .leading(tile(row_of(id), CHROME_ICON, None, k))
        .disabled(why.is_some())
        .on_press(pick)
        .build(k)
        .key(format!("handoff-{id}"));
    let reason = why.map(|why| text(why).font(META).color(k.ext::<Palette>().muted).wrap().shrink());
    row().w_full().gap(INLINE_GAP).center_y().child(button).children(reason)
}

fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(picker) = &app[&PICKER] else { return };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let note = |words: &str| text(words).font(BODY).color(p.muted).wrap().w_full();
    let content = match &picker.page {
        Page::Checking(_) => note("Checking accounts…"),
        Page::Models(_, _) => note("Loading models…"),
        Page::Programs(usage) => {
            let view = harness_view(&app[&STORE].snapshot().state, picker.session.environment_id());
            if view.loading {
                note("Checking harnesses…")
            } else if view.failed {
                note(view.why.as_deref().unwrap_or("Couldn't load harnesses"))
            } else if view.harnesses.is_empty() {
                note("No harnesses found")
            } else {
                col().w_full().gap(INLINE_GAP).children(view.harnesses.iter().map(
                    |harness| match Destination::checked(harness, usage) {
                        Ok(to) => program(&harness.id, None, move |app| list(app, to.clone()), &k),
                        Err(why) => program(&harness.id, Some(why), |_| {}, &k),
                    },
                ))
            }
        }
    };
    let body = col()
        .w(400.0)
        .padding(16.0)
        .gap(16.0)
        .child(text("Hand off to…").font(HEADING).color(p.foreground))
        .child(content)
        .child(
            row().w_full().justify_end().child(
                pill("Cancel", false)
                    .on_press(close)
                    .build(&k)
                    .key("handoff-cancel")
                    .autofocus(),
            ),
        );
    Dialog::new("handoff")
        .open(true)
        .modal(true)
        .label("Hand off to…")
        .scrim(el().fill(k.c.scrim))
        .layer_box(col().items_center().pt(70.0))
        .on_close(close)
        .content(popover::raised(&k, body, RADIUS))
        .build(over);
}

pub const STORIES: &[Story] = &[("handoff", |app| {
    stories::show(app, |_, cx, _| {
        let k = cx.kit();
        col().w(400.0).padding(16.0).gap(INLINE_GAP).children([
            program("pi", None, |_| {}, &k),
            program("claude", Some("Not signed in"), |_| {}, &k),
            program("agy", Some("Not installed"), |_| {}, &k),
        ])
    })
})];
