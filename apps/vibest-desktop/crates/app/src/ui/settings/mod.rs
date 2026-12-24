//! The settings: a page for the look, the keyboard, the alerts and the machines. A control changes crate::settings, and
//! whoever draws with it draws again.

pub mod alerts;
pub mod keyboard;
pub mod look;
pub mod machines;

use gpui_kit::component::alert::Alert;
use gpui_kit::component::setting::{
    NumberFieldOptions, SelectIndex, SettingField, SettingGroup, SettingItem, SettingPage, Settings as Pages,
    SettingsState,
};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AppContext as _, Context, Entity, FontWeight, IntoElement, ParentElement, Render, SharedString, Styled, Window, div,
};

use serde_json::{Value, json};

use self::keyboard::Waiting;
use super::parts::pane;
use super::shell::first_bar;
use crate::settings::{self, Range, Settings, files};
use crate::store::{Page, Store};
use crate::style::{EDGE, TITLE, scaled};

/// The pages, in their order.
pub const PAGES: [&str; 4] = ["Look", "Keyboard", "Alerts", "Machines"];

const PAGE_X: f32 = 16.;

pub struct SettingsView {
    store: Entity<Store>,
    /// The fonts of this Mac, the app's own two among them.
    fonts: Vec<String>,
    waiting: Entity<Waiting>,
    pages: Entity<SettingsState>,
    /// They are the page on screen.
    open: bool,
    /// What the herdr-core of this computer says of its machines.
    machines: Vec<Value>,
}

impl SettingsView {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |this, store, cx| {
            let open = *store.read(cx).page() == Page::Settings;
            if open && !this.open {
                this.read_machines(cx);
            }
            this.open = open;
            cx.notify();
        })
        .detach();
        cx.observe_global::<Settings>(|_, cx| cx.notify()).detach();
        cx.observe_global::<files::Files>(|_, cx| cx.notify()).detach();
        let waiting = cx.new(Waiting::new);
        cx.observe(&waiting, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            fonts: cx.text_system().all_font_names(),
            waiting,
            pages: cx.new(|cx| SettingsState::new(window, cx)),
            open: false,
            machines: vec![],
        }
    }

    fn read_machines(&self, cx: &mut Context<Self>) {
        let cores = self.store.read(cx).cores().clone();
        let list = cx
            .background_executor()
            .spawn(async move { cores.local().ok()?.call("machine.list", json!({})).ok() });
        cx.spawn(async move |this, cx| {
            let list = list.await.unwrap_or_default();
            let _ = this.update(cx, |this, cx| {
                this.machines = list["machines"].as_array().cloned().unwrap_or_default();
                cx.notify();
            });
        })
        .detach();
    }

    /// Goes to a page, by its place in [`PAGES`].
    pub fn show(&mut self, page: usize, cx: &mut Context<Self>) {
        let page = SelectIndex {
            page_ix: page,
            group_ix: None,
        };
        self.pages.update(cx, |pages, cx| pages.set_selected_index(page, cx));
    }
}

impl Render for SettingsView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mistakes = files::mistakes(cx);
        let title = div()
            .text_size(scaled(TITLE))
            .font_weight(FontWeight::SEMIBOLD)
            .child("Settings");
        let bar = first_bar(&self.store, cx).when(self.store.read(cx).sidebar_open(), |bar| bar.pl(scaled(PAGE_X)));
        let mistakes = (!mistakes.is_empty()).then(|| {
            let alert = Alert::warning("mistakes", mistakes.join("\n"));
            let alert = alert.title("These can't be used, and changes to them are not saved");
            div().px(scaled(PAGE_X)).pb(scaled(EDGE)).child(alert)
        });
        pane(cx)
            .flex_1()
            .child(bar.child(title))
            .children(mistakes)
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .child(Pages::new("settings-pages").state(&self.pages).pages([
                        look::page(&self.fonts, cx),
                        keyboard::page(&self.waiting, cx),
                        alerts::page(),
                        machines::page(&self.store, &self.machines, cx),
                    ])),
            )
    }
}

fn group(title: &'static str, items: impl IntoIterator<Item = SettingItem>) -> SettingGroup {
    SettingGroup::new().title(title).items(items)
}

fn page(title: &'static str, groups: impl IntoIterator<Item = SettingGroup>) -> SettingPage {
    SettingPage::new(title).groups(groups)
}

fn number(title: &'static str, range: Range, get: fn(&Settings) -> f64, set: fn(&mut Settings, f64)) -> SettingItem {
    let options = NumberFieldOptions {
        min: range.min,
        max: range.max,
        step: range.step,
    };
    let field = SettingField::number_input(
        options,
        move |cx| get(settings::get(cx)),
        move |value, cx| settings::change(cx, |settings| set(settings, value)),
    );
    SettingItem::new(title, field.default_value(get(&Settings::default())))
}

fn switch(title: &'static str, get: fn(&Settings) -> bool, set: fn(&mut Settings, bool)) -> SettingItem {
    let field = SettingField::switch(
        move |cx| get(settings::get(cx)),
        move |value, cx| settings::change(cx, |settings| set(settings, value)),
    );
    SettingItem::new(title, field.default_value(get(&Settings::default())))
}

/// One of a few values, each with its label.
fn choice<T: Copy + PartialEq + 'static>(
    title: &'static str,
    choices: &'static [(T, &'static str)],
    get: fn(&Settings) -> T,
    set: fn(&mut Settings, T),
) -> SettingItem {
    let label = move |settings: &Settings| -> SharedString {
        let mut choices = choices.iter();
        let chosen = choices.find(|(value, _)| *value == get(settings));
        chosen.map_or("", |(_, label)| *label).into()
    };
    let options = choices.iter().map(|(_, label)| option(label)).collect();
    let field = SettingField::dropdown(
        options,
        move |cx| label(settings::get(cx)),
        move |chosen, cx| {
            if let Some((value, _)) = choices.iter().find(|(_, label)| chosen == *label) {
                settings::change(cx, |settings| set(settings, *value));
            }
        },
    );
    SettingItem::new(title, field.default_value(label(&Settings::default())))
}

/// One of a list of names.
fn named(
    title: &'static str,
    names: &[String],
    get: fn(&Settings) -> &str,
    set: fn(&mut Settings, String),
) -> SettingItem {
    let field = SettingField::scrollable_dropdown(
        names.iter().map(|name| option(name)).collect(),
        move |cx| get(settings::get(cx)).to_string().into(),
        move |name, cx| settings::change(cx, |settings| set(settings, name.to_string())),
    );
    let usual = get(&Settings::default()).to_string();
    SettingItem::new(title, field.default_value(usual))
}

/// An entry of a dropdown that is its own label.
fn option(name: &str) -> (SharedString, SharedString) {
    let name = SharedString::from(name.to_string());
    (name.clone(), name)
}
