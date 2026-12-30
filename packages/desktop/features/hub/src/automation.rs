//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/automation.rs at aa0908a79; changed: Rune's elements,
//! and what the person does is a job that a tick takes the answer of.
//!
//! The Automation page (herdr-app vibest-hub): every automation, the active ones first, and beside them the selected one
//! with what it does and how it went.

use std::collections::{BTreeSet, HashMap};

use rune::{Cx, El, Tx, col, row, spacer, text};
use rune_kit::Kit;
use vibest_api::types::{
    AutomationActor, AutomationInfo, AutomationStatus, AutomationStoredAction, AutomationTarget, AutomationTrigger,
    SessionState,
};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::prose_files::scope_hub;
use vibest_client::store::{Page, STORE};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::attention::project_of;
use vibest_state::automations::{
    AutomationActions, AutomationSection, AutomationSessions, PlacedAutomation, ResolvedSession, ago,
    automation_actions, automation_now, automation_sections, creator_of, ends, fenced, has_failed, last_run_text,
    next_run, output_of, resolve_session, run_counts, status_text, target_text, trigger_label, trigger_with_zone,
};
use vibest_state::confirm_text::confirm_title;
use vibest_state::model::{HERE, Session, environment_place, is_disconnected, millis};
use vibest_state::watch::List;
use vibest_ui::beside::ListWidth;
use vibest_ui::parts::{counted_label, icon_button, list_line, pill};
use vibest_ui::style::{
    INLINE_GAP, LIST_ROW_PADDING, RADIUS_MD, SIZE_READ, SPACING_0_5, SPACING_2, SPACING_3, TEXT_BASE_SEMIBOLD, TEXT_SM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{dialog, icons, messages};

use crate::{LIST_WIDTH, empty, heading, line, list_and_detail, note, page, part, prose_in, scrolled, sheet, tile};

/// Code and output scroll past this height (herdr-app vibest-hub CODE_MAX).
const CODE_MAX: f32 = 420.0;
/// A section that folds shows at least so many without a click.
const FEW: usize = 3;
const ROW_GAP: f32 = SPACING_0_5;
const ROW_PAD: f32 = SPACING_2;

const TITLE: &str = "Automation";
const ABOUT: &str = "Scheduled and event-driven runs in every project.";

/// (environment id, automation id)
type Key = (String, String);

pub(crate) static AUTOMATION: Slot<Automation> = Slot::new();

pub(crate) struct Automation {
    selected: Option<Key>,
    /// The sections that show all their rows.
    unfolded: BTreeSet<&'static str>,
    sent: Vec<Sent>,
    looked_up: HashMap<Key, Option<ResolvedSession>>,
    looking: HashMap<Key, Job<Option<ResolvedSession>>>,
    list_width: ListWidth,
}

impl Default for Automation {
    fn default() -> Self {
        Self {
            selected: None,
            unfolded: BTreeSet::new(),
            sent: vec![],
            looked_up: HashMap::new(),
            looking: HashMap::new(),
            list_width: ListWidth::of(LIST_WIDTH),
        }
    }
}

/// What a person does with an automation.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Step {
    Pause,
    Resume,
    RunNow,
    Remove,
}

impl Step {
    fn verb(self) -> &'static str {
        match self {
            Self::Pause => "pause",
            Self::Resume => "resume",
            Self::RunNow => "run",
            Self::Remove => "remove",
        }
    }
}

/// A step that vibestd has not answered yet.
struct Sent {
    key: Key,
    name: String,
    step: Step,
    job: Job<Result<(), Error>>,
}

fn is_sent(app: &App, key: &Key) -> bool {
    app[&AUTOMATION].sent.iter().any(|sent| sent.key == *key)
}

fn take(app: &mut App, step: Step, key: Key, project_id: &str, name: String) {
    if is_sent(app, &key) {
        return;
    }
    let store = &app[&STORE];
    let (client, to, id) = (
        store.client().clone(),
        Target::project(&key.0, project_id),
        key.1.clone(),
    );
    let job = store.work().start(async move {
        match step {
            Step::Pause => client.automation_pause(&to, &id).await.map(|_| ()),
            Step::Resume => client.automation_resume(&to, &id).await.map(|_| ()),
            Step::RunNow => client.automation_run_now(&to, &id).await.map(|_| ()),
            Step::Remove => client.automation_remove(&to, &id).await,
        }
    });
    app[&AUTOMATION].sent.push(Sent { key, name, step, job });
}

fn resolve_in_hub(app: &App, environment_id: &str, selector: &str) -> ResolvedSession {
    let resolved = resolve_session(&app[&STORE].snapshot().state, environment_id, selector);
    if resolved.name.is_some() {
        return resolved;
    }
    if let Some(Some(known)) = app[&AUTOMATION]
        .looked_up
        .get(&(environment_id.into(), selector.into()))
    {
        return known.clone();
    }
    resolved
}

fn sessions_in_hub(app: &App, environment_id: &str, info: &AutomationInfo) -> AutomationSessions {
    let creator_id = match &info.actor {
        AutomationActor::Session(actor) => Some(actor.session_id.as_str()),
        _ => None,
    };
    let creator = creator_id.map(|id| resolve_in_hub(app, environment_id, id));
    let recipient = match &info.target {
        Some(AutomationTarget::Send(send)) if creator_id == Some(send.session_id.as_str()) => creator.clone(),
        Some(AutomationTarget::Send(send)) => Some(resolve_in_hub(app, environment_id, send.session_id.as_str())),
        _ => None,
    };
    AutomationSessions { creator, recipient }
}

fn session_refs(environment_id: &str, info: &AutomationInfo) -> Vec<Key> {
    let mut refs = vec![];
    if let AutomationActor::Session(actor) = &info.actor {
        refs.push((environment_id.into(), actor.session_id.to_string()));
    }
    if let Some(AutomationTarget::Send(send)) = &info.target {
        let key = (environment_id.into(), send.session_id.to_string());
        if !refs.contains(&key) {
            refs.push(key);
        }
    }
    refs
}

fn look_up_selected(app: &mut App) {
    if !matches!(app[&STORE].page(), Page::Automation) {
        return;
    }
    let Some((environment_id, automation_id)) = app[&AUTOMATION].selected.clone() else {
        return;
    };
    let missing: Vec<Key> = {
        let store = &app[&STORE];
        let snapshot = store.snapshot();
        if is_disconnected(&snapshot.state, &environment_id) {
            return;
        }
        let Some(info) = snapshot
            .automations
            .get(&environment_id)
            .and_then(|list| list.iter().find(|item| item.automation_id.as_str() == automation_id))
        else {
            return;
        };
        let hub = &app[&AUTOMATION];
        session_refs(&environment_id, info)
            .into_iter()
            .filter(|key| {
                !hub.looked_up.contains_key(key)
                    && !hub.looking.contains_key(key)
                    && resolve_session(&snapshot.state, &key.0, &key.1).name.is_none()
            })
            .collect()
    };
    for key in missing {
        let (client, target, selector) = (app[&STORE].client().clone(), Target::environment(&key.0), key.1.clone());
        let job = app[&STORE].work().start(async move {
            let session = client.session_get(&target, &selector).await.ok()?.session;
            let name = match session.title.as_str() == session.session_id.as_str() {
                true => "Untitled session".into(),
                false => session.title.clone(),
            };
            Some(ResolvedSession {
                id: Some(session.session_id.to_string()),
                name: Some(name),
                is_archived: session.state == SessionState::Archived,
            })
        });
        app[&AUTOMATION].looking.insert(key, job);
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    while let Some(at) = app[&AUTOMATION].sent.iter().position(|sent| sent.job.is_ready()) {
        let Sent {
            key,
            name,
            step,
            mut job,
        } = app[&AUTOMATION].sent.remove(at);
        match job.take() {
            Some(Err(error)) => {
                let failed = format!("Couldn't {} {name}", step.verb());
                messages::failed(app, failed, error.message(), tx);
            }
            Some(Ok(())) if step == Step::Remove && app[&AUTOMATION].selected.as_ref() == Some(&key) => {
                app[&AUTOMATION].selected = None;
            }
            _ => {}
        }
        has_changed = true;
    }
    let ready: Vec<Key> = app[&AUTOMATION]
        .looking
        .iter()
        .filter(|(_, job)| job.is_ready())
        .map(|(key, _)| key.clone())
        .collect();
    for key in ready {
        if let Some(mut job) = app[&AUTOMATION].looking.remove(&key)
            && let Some(found) = job.take()
        {
            app[&AUTOMATION].looked_up.insert(key, found);
            has_changed = true;
        }
    }
    look_up_selected(app);
    has_changed
}

pub(crate) fn view(app: &App, cx: &Cx<App>, k: &Kit, bar: El) -> El {
    let now = now();
    let automations = app[&STORE].snapshot().automations.iter();
    let all: Vec<PlacedAutomation> = automations
        .flat_map(|(environment_id, list)| list.iter().map(move |info| (environment_id.as_str(), info)))
        .collect();
    let chosen = app[&AUTOMATION]
        .selected
        .as_ref()
        .and_then(|(environment_id, automation_id)| {
            let mut all = all.iter();
            all.find(|(at, info)| at == environment_id && info.automation_id.as_str() == automation_id)
        });
    let body = match all.is_empty() {
        true => empty(
            app,
            &List::Automations,
            ("No automations yet.", "Create one with vibest automation."),
            &k.ext::<Palette>(),
        ),
        false => {
            let sections = automation_sections(all.iter().copied(), now).into_iter();
            let list = sections.map(|section| section_of(app, section, now, k)).collect();
            let detail = chosen.map(|item| detail(app, cx, *item, now, k));
            list_and_detail(
                cx,
                "automation",
                list,
                detail,
                "automation-list-edge",
                app[&AUTOMATION].list_width,
                |app| &mut app[&AUTOMATION].list_width,
            )
        }
    };
    page(app, bar, (TITLE, ABOUT), &List::Automations, body, k)
}

/// The automations of one kind under its name. A long one shows the rest after a click.
fn section_of(app: &App, section: AutomationSection, now: i64, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let AutomationSection { title, shown, items } = section;
    let count = items.len();
    let is_open = app[&AUTOMATION].unfolded.contains(title);
    let folds = shown.map(|shown| shown.max(FEW)).filter(|shown| count > *shown);
    let rows = folds.filter(|_| !is_open).unwrap_or(count);
    let fold = folds.map(|_| {
        let words = if is_open { "Show less" } else { "Show all" };
        row()
            .key(format!("automation-fold-{}", title.to_lowercase()))
            .px(LIST_ROW_PADDING)
            .py(ROW_PAD)
            .radius(RADIUS_MD)
            .hover_fill(p.accent)
            .child(text(words).font(TEXT_SM).color(p.muted_foreground))
            .focusable(true)
            .on_press(move |app: &mut App| {
                let unfolded = &mut app[&AUTOMATION].unfolded;
                if !unfolded.remove(title) {
                    unfolded.insert(title);
                }
            })
    });
    let (above, below) = if is_open { (fold, None) } else { (None, fold) };
    let head = list_line().child(counted_label(title, &count.to_string(), &p));
    let items = items.into_iter().take(rows);
    col()
        .key(format!("automations-{}", title.to_lowercase()))
        .w_full()
        .gap(ROW_GAP)
        .child(head)
        .children(above)
        .children(items.map(|item| list_row(app, item, now, k)))
        .children(below)
}

fn list_row(app: &App, (environment_id, info): PlacedAutomation, now: i64, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let group = project_of(store.groups(), environment_id, &info.project_id);
    let is_away = is_disconnected(state, environment_id);
    let key: Key = (environment_id.into(), info.automation_id.to_string());
    let is_on = app[&AUTOMATION].selected.as_ref() == Some(&key);
    let facts = [
        Some(group.map_or("Unknown project", |group| &group.label).to_string()),
        environment_place(state, environment_id).label,
        Some(trigger_label(&info.trigger)),
    ];
    let facts: Vec<String> = facts.into_iter().flatten().collect();
    let target_archived = sessions_in_hub(app, environment_id, info).target_archived();
    let (words, tone) = match is_away {
        true => ("Disconnected".into(), p.muted_foreground),
        false if has_failed(info, now) => (automation_now(info, now, target_archived), p.destructive_foreground),
        false => (automation_now(info, now, target_archived), p.muted_foreground),
    };
    let how = text(words).font(TEXT_XS).color(tone);
    let name = text(info.name.to_string()).font(TEXT_SM);
    let name = name
        .color(if is_away { p.muted_foreground } else { p.foreground })
        .truncate();
    let names = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(ROW_GAP)
        .child(name)
        .child(note(facts.join(" · "), &p).truncate());
    let row = row()
        .key(format!("automation-{}", key.1))
        .w_full()
        .center_y()
        .gap(INLINE_GAP)
        .px(LIST_ROW_PADDING)
        .py(ROW_PAD)
        .radius(RADIUS_MD)
        .children(group.map(|group| tile(app, group)))
        .child(names)
        .child(row().shrink_by(0.0).child(how));
    let row = match is_on {
        true => row.fill(p.selected),
        false => row.hover_fill(p.accent),
    };
    row.focusable(true)
        .on_press(move |app: &mut App| app[&AUTOMATION].selected = (!is_on).then(|| key.clone()))
}

fn detail(app: &App, cx: &Cx<App>, (environment_id, info): PlacedAutomation, now: i64, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let group = project_of(store.groups(), environment_id, &info.project_id);
    let machine = environment_place(state, environment_id)
        .label
        .unwrap_or_else(|| HERE.into());
    let is_away = is_disconnected(state, environment_id);
    let id = info.automation_id.as_str();
    let sessions = sessions_in_hub(app, environment_id, info);
    let target_archived = sessions.target_archived();
    let open_session = sessions.open(info, environment_id, group);
    let creator = creator_of(info, environment_id, group, sessions.creator.as_ref());
    let block = |name: &str, words: &str, language: &str| {
        let name = format!("automation-{name}-{id}");
        scrolled(app, name, &fenced(words, language), CODE_MAX, k)
    };
    let json = |value: &serde_json::Value| serde_json::to_string_pretty(value).unwrap_or_default();

    let is_active = info.status == AutomationStatus::Active;
    let next = if info.retry_at.is_some() {
        "Next retry"
    } else {
        "Next run"
    };
    let when = [
        Some(trigger_with_zone(info)),
        match &info.trigger {
            AutomationTrigger::Cron(trigger) => Some(format!("Cron {}", trigger.cron)),
            _ => None,
        },
        (is_active && !is_away && !target_archived).then(|| format!("{next} {}", next_run(info, now))),
        ends(info).map(|at| format!("Ends {at}")),
    ];
    let when = when.into_iter().flatten().map(|words| line(words, &p).wrap().w_full());
    let what = match &info.action {
        AutomationStoredAction::ActionPrompt(action) => {
            let scope = scope_hub(
                store,
                environment_id,
                info.project_id.as_str(),
                creator.as_ref().and_then(|creator| creator.opens),
            );
            let [w, h] = cx
                .layout_size("automation-detail-column")
                .unwrap_or([SIZE_READ + 2.0 * SPACING_3, 640.0]);
            let room = ((w - 2.0 * SPACING_3).min(SIZE_READ), h);
            let words = prose_in(app, &format!("automation-prompt-{id}"), &action.prompt, scope, room, k);
            part("Prompt", words, &p)
        }
        AutomationStoredAction::StoredActionCode(action) => {
            let file = action
                .code_file
                .as_ref()
                .map(|file| note(file.to_string(), &p).truncate());
            let args = action.code_args.as_ref();
            let args = args.map(|args| part("Arguments", block("args", &json(args), "json"), &p));
            let code = col()
                .w_full()
                .gap(INLINE_GAP)
                .children(file)
                .child(block("code", &action.code, "js"))
                .children(args);
            part("Code", code, &p)
        }
    };
    let counts = (info.run_count > 0 || info.failures > 0).then(|| note(run_counts(info), &p).wrap().w_full());
    let last = col()
        .w_full()
        .gap(INLINE_GAP)
        .child(line(last_run_text(info, now), &p).wrap().w_full())
        .children(counts)
        .children(output_of(info).map(|output| block("output", &output, "")));
    let status = if is_away {
        "disconnected"
    } else {
        status_text(info.status)
    };
    let close = icon_button(&icons::X, "Close details", false)
        .on_press(|app: &mut App| app[&AUTOMATION].selected = None)
        .build(k)
        .key("automation-close");
    let name = text(info.name.to_string()).font(TEXT_BASE_SEMIBOLD);
    let name = name.color(if is_away { p.dim } else { p.foreground }).wrap().w_full();
    let head = heading(app, group, &format!("{machine} · {status}"), &p);
    let shown = automation_actions(info, now, target_archived);
    let head = col()
        .w_full()
        .gap(INLINE_GAP)
        .child(head.child(spacer()).child(close))
        .child(name)
        .child(actions(app, (environment_id, info), shown, is_away, open_session, k));
    let maker = creator.as_ref().map(|creator| creator.name.as_str());
    let place = target_text(info, sessions.recipient.as_ref(), maker);
    let place = place.map(|place| part("Where", line(place, &p).wrap().w_full(), &p));
    let saved = info.state.as_ref();
    let saved = saved.map(|saved| part("Saved state", block("state", &json(saved), "json"), &p));
    let creator = creator.filter(|creator| creator.opens.is_none()).map(|creator| {
        let words = format!("{} · can't be opened", creator.name);
        part("Created by", line(words, &p).wrap().w_full(), &p)
    });
    let created = ago(millis(&info.created_at) as i64, now);
    sheet(&p)
        .child(head)
        .child(part("When", col().w_full().gap(ROW_GAP).children(when), &p))
        .children(place)
        .child(what)
        .child(part("Last run", last, &p))
        .children(saved)
        .children(creator)
        .child(note(format!("Created {created}"), &p).wrap_anywhere().w_full())
}

/// What a person can do with it, and the way to its target or creator session.
fn actions(
    app: &App,
    (environment_id, info): PlacedAutomation,
    shown: AutomationActions,
    is_away: bool,
    open_session: Option<&Session>,
    k: &Kit,
) -> El {
    let key: Key = (environment_id.into(), info.automation_id.to_string());
    let is_blocked = is_away || is_sent(app, &key);
    let action = |name: &str, label: &str, step: Step| {
        let id = format!("automation-{name}-{}", key.1);
        let (key, project_id, title) = (key.clone(), info.project_id.to_string(), info.name.to_string());
        pill(label, false)
            .disabled(is_blocked)
            .on_press(move |app: &mut App| take(app, step, key.clone(), &project_id, title.clone()))
            .build(k)
            .key(id)
    };
    let toggle = if shown.pause {
        Some(action("pause", "Pause", Step::Pause))
    } else if shown.resume {
        Some(action("resume", "Resume", Step::Resume))
    } else {
        None
    };
    let run = shown.run_now.then(|| action("run", "Run now", Step::RunNow));
    let open = open_session.map(|session| {
        let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
        pill("Open session", false)
            .on_press(move |app: &mut App| app[&STORE].open_session(&on, &session))
            .build(k)
            .key(format!("automation-open-{}", key.1))
    });
    let remove = shown.remove.then(|| {
        let id = format!("automation-remove-{}", key.1);
        let (key, project_id, name) = (key.clone(), info.project_id.to_string(), info.name.to_string());
        pill("Remove", false)
            .disabled(is_blocked)
            .on_press(move |app: &mut App| {
                let (key, project_id, name) = (key.clone(), project_id.clone(), name.clone());
                let title = confirm_title("Remove", &name);
                dialog::confirm(
                    app,
                    title,
                    "It leaves the list and cannot be restored.",
                    "Remove",
                    move |app: &mut App, _| take(app, Step::Remove, key, &project_id, name),
                );
            })
            .build(k)
            .key(id)
    });
    row()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP)
        .children(toggle)
        .children(run)
        .children(open)
        .children(remove)
}
