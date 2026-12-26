//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/machine.rs at aa0908a79; changed: Rune's
//! elements, the dialog is drawn as crates/ui draws its questions, and what is asked is a job that a tick takes the answer
//! of.
//!
//! Adds a machine, by its SSH address or by an invite code from it.

use rune::{Cx, El, ScrollSpec, TextEdit, Transition, Tx, col, el, row, text};
use rune_kit::headless::Dialog;
use rune_kit::{Button, ButtonVariant, Callout, ControlSize, Field, Kit, KitCx as _, TextInput, popover};
use serde_json::json;
use vibest_api::Error;
use vibest_api::types::{EnvironmentAddInput, EnvironmentAdded};
use vibest_client::ssh_hosts::{self, Host};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::motion;
use vibest_ui::parts::{pill, solid};
use vibest_ui::style::{CARD_INSET_X, CARD_INSET_Y, INLINE_GAP, RADIUS_MD, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::machines::command;

const TITLE: &str = "Add a machine";
/// The key of the field with the name.
const NAME: &str = "machine-name";
const WIDTH: f32 = 440.0;
const PADDING: f32 = 16.0;
/// How far under the top of the window it is.
const TOP: f32 = 70.0;
/// Five hosts and a half, so that more of them show.
const HOSTS_HEIGHT: f32 = 160.0;

/// What the fields ask for.
#[derive(Clone, PartialEq)]
struct Asked {
    name: String,
    /// An address or a code.
    from: String,
    by_code: bool,
}

impl Asked {
    /// The command that puts vibest on the machine and then adds it.
    fn install(&self) -> Option<String> {
        let Self { name, from, by_code } = self;
        // An address is a word of the command, never more.
        let is_plain = !by_code && from.chars().all(|c| c.is_ascii_alphanumeric() || "@.:_-".contains(c));
        is_plain.then(|| format!("vibest environment add {name} --ssh {from} --install"))
    }
}

/// Why vibestd did not add a machine, and the command that helps.
struct Refusal {
    asked: Asked,
    why: String,
    help: Option<String>,
}

pub(crate) static ADDING: Slot<Option<AddMachine>> = Slot::new();

#[derive(Default)]
pub(crate) struct AddMachine {
    name: TextEdit,
    /// An address or a code.
    from: TextEdit,
    by_code: bool,
    /// What vibestd was asked and has not answered yet.
    sent: Option<(Asked, Job<Result<EnvironmentAdded, Error>>)>,
    /// It is shown while the fields ask for the same.
    refusal: Option<Refusal>,
    /// Those of the person's SSH config.
    hosts: Vec<Host>,
}

impl AddMachine {
    fn asked(&self) -> Asked {
        Asked {
            name: self.name.text.trim().into(),
            from: self.from.text.trim().into(),
            by_code: self.by_code,
        }
    }

    /// Puts a host in the fields. A name that the person typed stays.
    fn choose(&mut self, host: &str) {
        let name = &self.name.text;
        if name.is_empty() || self.hosts.iter().any(|host| host.name == *name) {
            self.name = TextEdit::new(host);
        }
        self.from = TextEdit::new(host);
    }
}

pub fn open(app: &mut App) {
    let home = app[&STORE].cores().home();
    app[&ADDING] = Some(AddMachine {
        hosts: home.map(|home| ssh_hosts::hosts(&home)).unwrap_or_default(),
        ..AddMachine::default()
    });
}

pub fn close(app: &mut App) {
    app[&ADDING] = None;
}

fn add(app: &mut App, _: &mut Tx) {
    let Some(form) = &app[&ADDING] else { return };
    let asked = form.asked();
    if form.sent.is_some() || asked.from.is_empty() {
        return;
    }
    let target = match asked.by_code {
        true => json!({ "type": "iroh", "code": asked.from }),
        false => json!({ "type": "ssh", "destination": asked.from }),
    };
    let input = serde_json::from_value::<EnvironmentAddInput>(json!({ "name": asked.name, "target": target }));
    let client = app[&STORE].client().clone();
    let (sent, refusal) = match input {
        Ok(input) => {
            let work = app[&STORE].work();
            let job = work.start(async move { client.environment_add(&input).await });
            (Some((asked, job)), None)
        }
        Err(_) => {
            let why = "A name has letters, digits, dots, - and _, and no spaces.".into();
            (None, Some(Refusal { asked, why, help: None }))
        }
    };
    if let Some(form) = &mut app[&ADDING] {
        (form.sent, form.refusal) = (sent, refusal);
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let sent = app[&ADDING].as_ref().and_then(|form| form.sent.as_ref());
    if !sent.is_some_and(|(_, job)| job.is_ready()) {
        return false;
    }
    let sent = app[&ADDING].as_mut().and_then(|form| form.sent.take());
    let Some((asked, Some(answer))) = sent.map(|(asked, mut job)| (asked, job.take())) else {
        return false;
    };
    match answer {
        Ok(added) => {
            close(app);
            messages::done(app, format!("Added {}", asked.name), tx);
            for note in added.notes {
                messages::show(app, Message::new(Kind::Info, note.message), tx);
            }
        }
        Err(error) => {
            let why = error.message();
            // vibestd names this command when the machine has no vibest, or an older one.
            let help = asked.install().filter(|_| why.contains("--install"));
            if let Some(form) = &mut app[&ADDING] {
                form.refusal = Some(Refusal { asked, why, help });
            }
        }
    }
    true
}

/// A host of the SSH config, which a press puts in the fields.
fn host(app: &App, host: &Host, p: &Palette) -> El {
    let user = host.user.as_ref().map(|user| format!("{user}@")).unwrap_or_default();
    let at = host.address.as_ref().map(|address| format!("{user}{address}"));
    let is_added = app[&STORE].snapshot().state.environments.iter().any(|machine| {
        let target = json!(machine.target);
        let address = target["destination"].as_str().unwrap_or_default();
        let address = address.rsplit('@').next().unwrap_or_default();
        address == host.name || Some(address) == host.address.as_deref()
    });
    let small = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground);
    let name = host.name.clone();
    row()
        .key(format!("ssh-host-{name}"))
        .w_full()
        .center_y()
        .px(CARD_INSET_X)
        .py(CARD_INSET_Y)
        .gap(INLINE_GAP)
        .radius(RADIUS_MD)
        .hover_fill(p.accent)
        .child(text(name.as_str()).font(TEXT_SM).color(p.foreground))
        .child(small(&at.unwrap_or_default()).truncate().grow(1.0).shrink().min_w(0.0))
        .children(is_added.then(|| small("Added")))
        .focusable(true)
        .on_press(move |app: &mut App, tx: &mut Tx| {
            if let Some(form) = &mut app[&ADDING] {
                form.choose(&name);
                // Enter adds it from there.
                tx.focus(NAME, false);
            }
        })
}

/// The two fields, and how a machine is found: by an address or by a code.
fn fields(form: &AddMachine, k: &Kit) -> [El; 3] {
    let way = |name: &str, label: &str, by_code: bool| {
        let is_on = form.by_code == by_code;
        pill(label, is_on)
            .pressed(is_on)
            .on_press(move |app: &mut App| {
                if let Some(form) = &mut app[&ADDING] {
                    form.by_code = by_code;
                }
            })
            .build(k)
            .key(name)
    };
    let ways = row()
        .gap(INLINE_GAP)
        .child(way("add-by-ssh", "SSH address", false))
        .child(way("add-by-code", "Invite code", true));
    let name = TextInput::new(&form.name)
        .label("Name")
        .width(None)
        .on_edit_opt(|app: &mut App| Some(&mut app[&ADDING].as_mut()?.name))
        .on_submit(add)
        .autofocus()
        .build(k)
        .key(NAME);
    let (label, hint) = match form.by_code {
        true => (
            "Invite code",
            "Run `vibest environment invite` on the other machine and paste its code.",
        ),
        false => (
            "SSH address",
            "user@host, user@host:port, or a Host of your SSH config.",
        ),
    };
    let from = TextInput::new(&form.from)
        .label(label)
        .width(None)
        .on_edit_opt(|app: &mut App| Some(&mut app[&ADDING].as_mut()?.from))
        .on_submit(add)
        .build(k)
        .key("machine-from");
    [
        ways,
        Field::new().label("Name").control(name).build(k),
        Field::new().label(label).suffix(hint).control(from).build(k),
    ]
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(form) = &app[&ADDING] else { return };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let hosts = (!form.by_code && !form.hosts.is_empty()).then(|| {
        let hosts = form.hosts.iter().map(|each| host(app, each, &p));
        let hosts = col().key("ssh-hosts").w_full().max_h(HOSTS_HEIGHT).children(hosts);
        hosts.scroll(ScrollSpec::default())
    });
    let doing = form.sent.is_some().then(|| {
        text("Connecting…")
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .key("machine-doing")
    });
    let asked = form.asked();
    let refusal = form.refusal.as_ref().filter(|refusal| refusal.asked == asked);
    let refusal = refusal.map(|Refusal { why, help, .. }| {
        let why = Callout::danger()
            .description(why.as_str())
            .wrap_anywhere()
            .role("alert");
        let help = help.clone().map(|line| command(app, "install", "Install", line, &k));
        col()
            .key("machine-refusal")
            .w_full()
            .gap(INLINE_GAP)
            .items_start()
            .child(why.build(&k).key("machine-refused"))
            .children(help)
    });
    let large = |label: &str| Button::new(label).control_size(ControlSize::Large);
    let no = large("Cancel").variant(ButtonVariant::Outline).on_press(close);
    let yes = solid(large("Add")).disabled(form.sent.is_some()).on_press(add);
    let buttons = row()
        .key("machine-buttons")
        .w_full()
        .justify_end()
        .gap(INLINE_GAP)
        .child(no.build(&k).key("machine-no"))
        .child(yes.build(&k).key("machine-yes"));
    let dialog = col()
        .w(WIDTH)
        .padding(PADDING)
        .gap(PADDING)
        .child(text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground))
        .children(fields(form, &k))
        .children(hosts)
        .children(doing)
        .children(refusal)
        .child(buttons);
    let dialog =
        popover::raised(&k, dialog, RADIUS_MD).transition(motion::fade().combined(Transition::offset(0.0, -8.0)));
    Dialog::new("add-machine-dialog")
        .open(true)
        .modal(true)
        .label(TITLE)
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().items_center().pt(TOP))
        .on_close(close)
        .content(dialog)
        .build(over);
}

#[cfg(test)]
mod tests {
    use rune::TextEdit;
    use vibest_client::ssh_hosts::Host;

    use super::AddMachine;

    #[test]
    fn the_name_follows_the_host_until_the_person_types_one() {
        let host = |name: &str| Host {
            name: name.into(),
            user: None,
            address: None,
        };
        let mut form = AddMachine {
            hosts: vec![host("studio"), host("box")],
            ..AddMachine::default()
        };
        form.choose("studio");
        form.choose("box");
        assert_eq!((form.name.text.as_str(), form.from.text.as_str()), ("box", "box"));
        form.name = TextEdit::new("mine");
        form.choose("studio");
        assert_eq!((form.name.text.as_str(), form.from.text.as_str()), ("mine", "studio"));
    }
}
