//! Adds a machine, by its SSH address or by an invite code from it.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::alert::Alert;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    App, AppContext as _, ClipboardItem, Context, Entity, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, px,
};
use serde_json::json;
use vibest_api::types::EnvironmentAddInput;

use super::{Opens, toast};
use crate::glass;
use crate::store::Store;
use crate::style::{INLINE_GAP, SECTION_GAP, palette, scaled};
use crate::terminals;
use crate::ui::parts::{pill, small};

pub const OPEN: Opens = Some(open);

const WIDTH: f32 = 440.;

struct AddMachine {
    store: Entity<Store>,
    name: Entity<InputState>,
    /// An address or a code.
    from: Entity<InputState>,
    by_code: bool,
    adding: bool,
    /// Why it was not added, and the command that helps.
    refusal: Option<(String, Option<String>)>,
}

pub fn open(store: Entity<Store>, window: &mut Window, cx: &mut App) {
    let form = cx.new(|cx| AddMachine {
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
    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let value = |field: &Entity<InputState>| field.read(cx).value().trim().to_string();
        let (name, from) = (value(&self.name), value(&self.from));
        if self.adding || from.is_empty() {
            return;
        }
        cx.notify();
        let target = match self.by_code {
            true => json!({ "type": "iroh", "code": from }),
            false => json!({ "type": "ssh", "destination": from }),
        };
        let input = json!({ "name": name, "target": target });
        let Ok(input) = serde_json::from_value::<EnvironmentAddInput>(input) else {
            let why = "A name has letters, digits, dots, - and _, and no spaces.";
            self.refusal = Some((why.into(), None));
            return;
        };
        self.adding = true;
        self.refusal = None;
        // An address is a word of the command, never more.
        let plain = from.chars().all(|c| c.is_ascii_alphanumeric() || "@.:_-".contains(c));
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
                        this.refusal = Some((why, help));
                    }
                }
            });
        })
        .detach();
    }
}

impl Render for AddMachine {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let way = |name: &str, label: &'static str, by_code: bool| {
            pill(name, label, self.by_code == by_code, false, cx)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.by_code = by_code;
                    this.refusal = None;
                    cx.notify();
                }))
                .test_support()
        };
        let hint = match self.by_code {
            true => "Run `vibest environment invite` on the other machine and paste its code.",
            false => "user@host, user@host:port, or a Host of your SSH config.",
        };
        let refusal = self.refusal.as_ref().map(|(why, help)| {
            v_flex()
                .gap(scaled(INLINE_GAP))
                .items_start()
                .child(Alert::error("machine-refused", why.clone()))
                .children(
                    help.as_ref()
                        .map(|help| command("install", "Install", help.clone(), &self.store, cx)),
                )
        });
        v_flex()
            .gap(scaled(SECTION_GAP))
            .child(small("Name", p))
            .child(Input::new(&self.name))
            .child(
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(way("add-by-ssh", "SSH address", false))
                    .child(way("add-by-code", "Invite code", true)),
            )
            .child(Input::new(&self.from))
            .child(small(hint, p))
            .children(self.adding.then(|| small("Connecting…", p)))
            .children(refusal)
    }
}

/// A command for the person: one button runs it in a terminal, the one beside it copies it.
pub fn command(
    name: &str,
    label: &'static str,
    line: String,
    store: &Entity<Store>,
    cx: &App,
) -> impl IntoElement + use<> {
    let (store, copied) = (store.clone(), line.clone());
    let run = pill(name, label, false, false, cx).on_click(move |_, window, cx| {
        // The dialog that offers it would cover the terminal.
        window.close_dialog(cx);
        terminals::run(&store, line.clone(), window, cx);
    });
    let copy = pill(format!("copy-{name}"), "Copy command", false, false, cx).on_click(move |_, window, cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(copied.clone()));
        toast::done("Copied", window, cx);
    });
    h_flex()
        .gap(scaled(INLINE_GAP))
        .child(run.test_support())
        .child(copy.test_support())
}
