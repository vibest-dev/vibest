//! The panel's Notes: the project's notes.md as formatted text.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::text::TextView;
use gpui_kit::component::v_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::{Error, Location, Target};
use vibest_state::model::is_disconnected;
use vibest_state::panel_data::{LOADING, NO_PROJECT};
use vibest_state::panel_tabs::PanelTab;

use crate::store::Store;
use crate::style::{BODY, META, PANEL_INSET, color, palette, scaled};
use crate::ui::Slot;
use crate::ui::parts::{id, pane_text};

pub const VIEW: Slot = Some(|store, _, cx| cx.new(|cx| Notes::new(store, cx)).into());

const LOAD_FAILED: &str = "Couldn't load notes";

/// What was asked for: the environment and the project, when that changed last, and whether its machine is away.
type Asked = (String, String, i64, bool);

pub struct Notes {
    store: Entity<Store>,
    /// None while the page is not shown, so that showing it reads the notes again.
    asked: Option<Asked>,
    /// The notes read last and the project they are of; empty when it has none.
    text: Option<(String, SharedString)>,
    failed: bool,
}

impl Notes {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |notes, _, cx| notes.follow(cx)).detach();
        let mut notes = Self {
            store,
            asked: None,
            text: None,
            failed: false,
        };
        notes.follow(cx);
        notes
    }

    fn follow(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let member = store
            .project()
            .filter(|_| store.shows(PanelTab::Notes))
            .map(|data| &data.member);
        let asked = member.map(|member| {
            let environment_id = member.place.environment_id.clone();
            let away = is_disconnected(&store.snapshot().state, &environment_id);
            (
                environment_id,
                member.project.id().to_string(),
                member.project.changed_at,
                away,
            )
        });
        if self.asked == asked {
            return;
        }
        self.asked = asked.clone();
        self.failed = false;
        let Some((environment_id, project_id, ..)) = asked.clone() else {
            return;
        };
        let client = store.client().clone();
        cx.spawn(async move |this, cx| {
            let target = Target::environment(&environment_id);
            let folder = Location::Folder(project_id.clone());
            let read = client.fs_read(&target, &folder, "notes.md").await;
            let _ = this.update(cx, |notes, cx| {
                if notes.asked != asked {
                    return;
                }
                match read {
                    Ok(bytes) => notes.text = Some((project_id, String::from_utf8_lossy(&bytes).into_owned().into())),
                    Err(Error::Api { tag, .. }) if tag == "FileNotFound" => {
                        notes.text = Some((project_id, SharedString::default()))
                    }
                    Err(_) => notes.failed = true,
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}

impl Render for Notes {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let say = |text: &'static str| -> AnyElement { pane_text(text, p).into_any_element() };
        let Some(member) = self.store.read(cx).project().map(|data| &data.member) else {
            return say(NO_PROJECT);
        };
        let text = self
            .text
            .as_ref()
            .filter(|(project_id, _)| project_id == member.project.id());
        match text {
            None if self.failed => say(LOAD_FAILED),
            None => say(LOADING),
            Some((_, text)) if text.trim().is_empty() => say(if self.failed { LOAD_FAILED } else { "No notes yet." }),
            Some((project_id, text)) => v_flex()
                .size_full()
                .min_h_0()
                .when(self.failed, |page| {
                    page.child(
                        div()
                            .px(scaled(PANEL_INSET))
                            .pt(scaled(PANEL_INSET))
                            .text_size(scaled(META))
                            .text_color(color(p.dim))
                            .child(LOAD_FAILED),
                    )
                })
                .child(
                    div()
                        .id("notes")
                        .flex_1()
                        .min_h_0()
                        .overflow_y_scroll()
                        .test_support()
                        .px(scaled(20.))
                        .py(scaled(16.))
                        .text_size(scaled(BODY))
                        .text_color(color(p.foreground))
                        .child(TextView::markdown(id(format!("notes-{project_id}")), text.clone()).selectable(true)),
                )
                .into_any_element(),
        }
    }
}
