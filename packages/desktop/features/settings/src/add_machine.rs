//! Adds a machine, by its SSH address or by an invite code from it.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    App, AppContext as _, ClipboardItem, Context, Div, Entity, InteractiveElement, IntoElement, ParentElement, Render,
    SharedString, Stateful, StatefulInteractiveElement, Styled, Window, div, px,
};
use serde_json::json;
use vibest_api::types::EnvironmentAddInput;

use super::{Opens, toast};
use crate::glass;
use crate::ssh_hosts::{self, Host};
use crate::store::Store;
use crate::style::{BODY, CARD_INSET_X, CARD_INSET_Y, INLINE_GAP, RADIUS, SECTION_GAP, palette, scaled};
use crate::terminals;
use crate::ui::parts::{color, id, pill, small};

pub const OPEN: Opens = Some(open);

const WIDTH: f32 = 440.;
/// Five hosts and a half, so that more of them show.
const HOSTS_HEIGHT: f32 = 160.;

/// What the fields ask for.
#[derive(Clone, PartialEq)]
struct Asked {
    name: String,
    /// An address or a code.
    from: String,
    by_code: bool,
}

/// Why vibestd did not add a machine, and the command that helps.
struct Refusal {
    asked: Asked,
    why: String,
    help: Option<String>,
}

struct AddMachine {
    store: Entity<Store>,
    name: Entity<InputState>,
    /// An address or a code.
    from: Entity<InputState>,
    by_code: bool,
    adding: bool,
    /// It is shown while the fields ask for the same.
    refusal: Option<Refusal>,
    /// Those of the person's SSH config.
    hosts: Vec<Host>,
}

pub fn open(store: Entity<Store>, window: &mut Window, cx: &mut App) {
    let home = store.read(cx).cores().home();
    let form = cx.new(|cx| AddMachine {
        hosts: home.map(|home| ssh_hosts::hosts(&home)).unwrap_or_default(),
        store,
        name: cx.new(|cx| InputState::new(window, cx)),
        from: cx.new(|cx| InputState::new(window, cx)),
        by_code: false,
        adding: false,
        refusal: None,
    });
    let name = form.read(cx).name.clone();
    // Kit draws the buttons of an alert dialog only.
    window.open_alert_dialog(cx, move |dialog, _, cx| {
        let filled = form.clone();
        glass::surface(dialog, cx)
            .width(px(WIDTH))
            .title("Add a machine")
            .child(form.clone())
            .ok_text("Add")
            .show_cancel(true)
            .on_ok(move |_, window, cx| {
                filled.update(cx, |form, cx| form.add(window, cx));
                // It closes when the machine is added.
                false
            })
    });
    // Kit gives the dialog the keyboard when it opens, so the field asks for it after that.
    name.update(cx, |name, cx| name.focus(window, cx));
}

impl AddMachine {
    fn asked(&self, cx: &App) -> Asked {
        let value = |field: &Entity<InputState>| field.read(cx).value().trim().to_string();
        Asked {
            name: value(&self.name),
            from: value(&self.from),
            by_code: self.by_code,
        }
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let asked = self.asked(cx);
        if self.adding || asked.from.is_empty() {
            return;
        }
        cx.notify();
        let Asked { name, from, by_code } = asked.clone();
        let target = match by_code {
            true => json!({ "type": "iroh", "code": from }),
            false => json!({ "type": "ssh", "destination": from }),
        };
        let input = json!({ "name": name, "target": target });
        let Ok(input) = serde_json::from_value::<EnvironmentAddInput>(input) else {
            let why = "A name has letters, digits, dots, - and _, and no spaces.".into();
            self.refusal = Some(Refusal { asked, why, help: None });
            return;
        };
        self.adding = true;
        self.refusal = None;
        // An address is a word of the command, never more.
        let plain = !by_code && from.chars().all(|c| c.is_ascii_alphanumeric() || "@.:_-".contains(c));
        let install = format!("vibest environment add {name} --ssh {from} --install");
        let client = self.store.read(cx).client().clone();
        cx.spawn_in(window, async move |this, cx| {
            let added = client.environment_add(&input).await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.adding = false;
                cx.notify();
                match added {
                    Ok(added) => {
                        window.close_dialog(cx);
                        toast::done(format!("Added {name}"), window, cx);
                        for note in added.notes {
                            window.push_notification(Notification::info(note.message), cx);
                        }
                    }
                    Err(error) => {
                        let why = error.message();
                        // vibestd names this command when the machine has no vibest, or an older one.
                        let help = (plain && why.contains("--install")).then_some(install);
                        this.refusal = Some(Refusal { asked, why, help });
                    }
                }
            });
        })
        .detach();
    }
}

impl AddMachine {
    /// A host of the SSH config, which a click puts in the fields.
    fn host(&self, host: &Host, cx: &Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let hover = color(p.hover);
        let user = host.user.as_ref().map(|user| format!("{user}@")).unwrap_or_default();
        let at = host.address.as_ref().map(|address| format!("{user}{address}"));
        let machines = &self.store.read(cx).snapshot().state.environments;
        let added = machines.iter().any(|machine| {
            let target = json!(machine.target);
            let address = target["destination"].as_str().unwrap_or_default();
            let address = address.rsplit('@').next().unwrap_or_default();
            address == host.name || Some(address) == host.address.as_deref()
        });
        let name = host.name.clone();
        h_flex()
            .id(id(format!("ssh-host-{name}")))
            .px(scaled(CARD_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .child(div().flex_none().text_size(scaled(BODY)).child(name.clone()))
            .child(small(at.unwrap_or_default(), p).flex_1().min_w_0().truncate())
            .children(added.then(|| small("Added", p).flex_none()))
            .on_click(cx.listener(move |this, _, window, cx| {
                this.from
                    .update(cx, |from, cx| from.set_value(name.clone(), window, cx));
                if this.name.read(cx).value().is_empty() {
                    this.name
                        .update(cx, |field, cx| field.set_value(name.clone(), window, cx));
                }
                cx.notify();
            }))
            .test_support()
    }
}

impl Render for AddMachine {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let way = |name: &str, label: &'static str, by_code: bool| {
            pill(name, label, self.by_code == by_code, false, cx)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.by_code = by_code;
                    cx.notify();
                }))
                .test_support()
        };
        let hint = match self.by_code {
            true => "Run `vibest environment invite` on the other machine and paste its code.",
            false => "user@host, user@host:port, or a Host of your SSH config.",
        };
        let asked = self.asked(cx);
        let refusal = self.refusal.as_ref().filter(|refusal| refusal.asked == asked);
        let refusal = refusal.map(|Refusal { why, help, .. }| {
            v_flex()
                .gap(scaled(INLINE_GAP))
                .items_start()
                .child(Alert::error("machine-refused", why.clone()))
                .children(
                    help.as_ref()
                        .map(|help| command("install", "Install".into(), help.clone(), &self.store, cx)),
                )
        });
        let hosts = (!self.by_code && !self.hosts.is_empty()).then(|| {
            v_flex()
                .id("ssh-hosts")
                .max_h(scaled(HOSTS_HEIGHT))
                .overflow_y_scroll()
                .children(self.hosts.iter().map(|host| self.host(host, cx)))
        });
        v_flex()
            .gap(scaled(SECTION_GAP))
            .child(
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(way("add-by-ssh", "SSH address", false))
                    .child(way("add-by-code", "Invite code", true)),
            )
            .child(small("Name", p))
            // Tab goes from the name to the address.
            .child(Input::new(&self.name))
            .child(Input::new(&self.from))
            .child(small(hint, p))
            .children(hosts)
            .children(self.adding.then(|| small("Connecting…", p)))
            .children(refusal)
    }
}

/// A command for the person: one button runs it in a terminal, the one beside it copies it.
pub fn command(
    name: &str,
    label: SharedString,
    line: String,
    store: &Entity<Store>,
    cx: &App,
) -> impl IntoElement + use<> {
    let copy = copy(name, line.clone(), cx);
    let store = store.clone();
    let run = pill(name, label, false, false, cx).on_click(move |_, window, cx| {
        terminals::run(&store, line.clone(), window, cx);
    });
    h_flex()
        .gap(scaled(INLINE_GAP))
        .child(run.test_support())
        .child(copy.test_support())
}

/// Copies a command that the person runs themselves.
pub fn copy(name: &str, line: String, cx: &App) -> Stateful<Div> {
    pill(format!("copy-{name}"), "Copy command", false, false, cx).on_click(move |_, window, cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(line.clone()));
        toast::done("Copied", window, cx);
    })
}
