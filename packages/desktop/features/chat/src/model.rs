//! What the agent runs with, beside the words of a message: its model and effort in one menu, and how full its context is.

use rune::{Cx, El, Side, Tx, el, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem, MenuState, ProgressCircle};
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::identity::{Field, RowId};
use vibest_state::runs::{Offer, Offers, Runs};
use vibest_ui::choose::{Choice, Choices};
use vibest_ui::look::for_menu;
use vibest_ui::parts::menu_note;
use vibest_ui::style::{
    BUTTON_SM_HEIGHT, CONTROL_INSET_X, INLINE_GAP_TIGHT, RADIUS_MD, SIZE_ICON, SIZE_ICON_SM, TEXT_SM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{choose, icons};

use crate::field::{self, name};
use crate::line::{keeps_first, single_line};

/// In a narrower field the button is its arrow alone: a letter or two of the model say nothing.
const WORDS_FROM: f32 = 160.0;
/// More models than these are chosen from a list that is searched by typing.
const FEW: usize = 8;
const WIDTH: f32 = 220.0;

/// The menu of one pane, by its key.
static MENU: Slot<(Option<Field>, MenuState)> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&MENU).layer(Layer::Menu, menu);
}

fn key(pane: &Field) -> String {
    name("model", pane)
}

/// Says the model and the effort, and opens the menu where they can be changed.
pub fn button(app: &App, cx: &Cx<App>, pane: &Field, k: &Kit, p: &Palette) -> Option<El> {
    let runs = app[&STORE].runs(pane)?;
    if runs.model.is_none() && !runs.can_change {
        return None;
    }
    let model = runs.model.as_deref().unwrap_or("Model");
    let model = single_line(model).font(TEXT_SM).color(p.foreground).shrink().min_w(0.0);
    let effort = runs
        .effort
        .as_deref()
        .map(|effort| text(effort).font(TEXT_SM).color(p.muted_foreground));
    // The effort stays beside the arrow.
    let says = keeps_first(model, effort).justify_end().gap(INLINE_GAP_TIGHT);
    let words = row()
        .h(BUTTON_SM_HEIGHT)
        .shrink()
        .min_w(0.0)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_MD);
    if !runs.can_change {
        return Some(words.key(name("runs", pane)).label(said(&runs)).child(says));
    }
    let is_arrow = cx.layout_with(&name("frame", pane), |[_, _, wide, _]| wide < WORDS_FROM);
    let trigger = words
        .children((is_arrow != Some(true)).then_some(says))
        .key(name("runs", pane))
        .label(said(&runs))
        .focusable(true)
        .hover_fill(p.accent)
        .child(icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(p.muted_foreground));
    let of = pane.clone();
    let toggle = move |app: &mut App| {
        let direct = app[&STORE]
            .runs(&of)
            .zip(app[&STORE].run_offers(&of))
            .filter(|(runs, offers)| opens_search_directly(runs, offers));
        if let Some((_, offers)) = direct {
            app[&MENU] = (None, MenuState::default());
            choose_model(app, &of, offers.models);
            return;
        }
        let is_open = is_open(app, &of);
        app[&MENU] = (Some(of.clone()), MenuState::with_open(!is_open));
    };
    let menu = Menu::new(key(pane)).trigger(trigger).open(is_open(app, pane));
    Some(menu.on_toggle(toggle).build_trigger(k).shrink().min_w(0.0))
}

fn said(runs: &Runs) -> String {
    let prefix = if runs.has_efforts { "Model and effort" } else { "Model" };
    let parts = [runs.model.as_deref(), runs.effort.as_deref()];
    let parts: Vec<&str> = parts.into_iter().flatten().collect();
    if parts.is_empty() {
        return prefix.into();
    }
    format!("{prefix}: {}", parts.join(", "))
}

fn is_open(app: &App, pane: &Field) -> bool {
    let (of, menu) = &app[&MENU];
    of.as_ref() == Some(pane) && menu.is_open()
}

fn opens_search_directly(runs: &Runs, offers: &Offers) -> bool {
    offers.models.len() > FEW
        && !offers.models.iter().any(|offer| offer.is_now)
        && offers.efforts.is_empty()
        && !runs.is_kept
}

fn menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let (Some(pane), state) = &app[&MENU] else { return };
    if !state.is_open() {
        return;
    }
    let store = &app[&STORE];
    let (Some(runs), Some(offers)) = (store.runs(pane), store.run_offers(pane)) else {
        return;
    };
    let mut menu = Menu::new(key(pane)).min_width(WIDTH);
    if !offers.models.is_empty() {
        menu = menu.group_label("Model");
        let is_long = offers.models.len() > FEW;
        for offer in offers.models.iter().filter(|offer| !is_long || offer.is_now) {
            menu = menu.item(item(pane, offer));
        }
        if is_long {
            let of = pane.clone();
            let label = if offers.models.iter().any(|offer| offer.is_now) {
                "Other models…"
            } else {
                "Choose a model…"
            };
            let more = MenuItem::new(label).key("chat-models");
            menu = menu.item(more.on_select(move |app: &mut App| {
                if let Some(offers) = app[&STORE].run_offers(&of) {
                    choose_model(app, &of, offers.models);
                }
            }));
        }
    }
    if !offers.efforts.is_empty() {
        menu = menu.group_label("Effort");
        for offer in &offers.efforts {
            menu = menu.item(item(pane, offer));
        }
    }
    if runs.is_kept {
        menu = menu
            .separator()
            .item(menu_note("Also for the sessions you start later"));
    }
    menu.open_state(state, state_of)
        .build_overlay(&for_menu(&cx.kit()), over);
}

fn state_of(app: &mut App) -> &mut MenuState {
    &mut app[&MENU].1
}

fn item(pane: &Field, offer: &Offer) -> MenuItem {
    let (pane, to) = (pane.clone(), offer.to.clone());
    MenuItem::new(&offer.name)
        .key(format!("chat-run-{}", offer.id()))
        .checked(offer.is_now)
        .on_select_tx(move |app: &mut App, tx: &mut Tx| {
            app[&STORE].switch_model(&pane, to.clone());
            field::choose(&pane, tx);
        })
}

/// Lets the person choose a model by typing, under the names of the providers, over the button that says it.
fn choose_model(app: &mut App, pane: &Field, models: Vec<Offer>) {
    let mut sections: Vec<choose::Section> = vec![];
    for offer in models {
        let id = offer.id();
        let provider = offer.provider.unwrap_or_else(|| "Models".into());
        let of = pane.clone();
        let choice = Choice::new(id, offer.name, move |app, tx| {
            app[&STORE].switch_model(&of, offer.to);
            field::choose(&of, tx);
        });
        let choice = choice.words(provider.clone()).here(offer.is_now);
        match sections.iter_mut().find(|(name, _)| *name == provider) {
            Some((_, rows)) => rows.push(choice),
            None => sections.push((provider, vec![choice])),
        }
    }
    let choices = Choices {
        own: "chat-models",
        asks: "Choose a model",
        sections,
    };
    choose::choose_over(app, name("runs", pane), name("frame", pane), choices);
}

/// How full the context of the agent is, as a ring with its full wording under the pointer. Its line is there before
/// the ring, so that the field over it does not move when the ring comes.
pub fn context(app: &App, pane: &RowId, k: &Kit, p: &Palette) -> El {
    let line = row().w_full().h(SIZE_ICON).px(CONTROL_INSET_X).justify_end();
    let Some(used) = app[&STORE].used(pane) else {
        return line;
    };
    let ring = ProgressCircle::new(used.share)
        .size(SIZE_ICON)
        .color(p.muted_foreground)
        .label("Context")
        .value_text(&used.words)
        .build(k);
    // Beside it nothing is covered: over it are the model and the button that stops the agent. A hint of two lines
    // stands lower than the ring, to end under the field.
    let low = if used.words.contains('\n') { 5.0 } else { 0.0 };
    let ring = row()
        .key(format!("chat-context-{pane}"))
        .label(used.words.clone())
        .help(used.words)
        .help_side(Side::Left)
        .help_anchor("context-hint")
        .child(ring)
        .child(el().key("context-hint").absolute(0.0, low).size(SIZE_ICON, SIZE_ICON));
    line.child(ring)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runs_with(model: Option<&str>, effort: Option<&str>, has_efforts: bool) -> Runs {
        Runs {
            model: model.map(String::from),
            effort: effort.map(String::from),
            has_efforts,
            can_change: true,
            is_kept: false,
        }
    }

    #[test]
    fn label_omits_empty_place_when_no_model_or_effort_is_known() {
        assert_eq!(said(&runs_with(None, None, false)), "Model");
        assert_eq!(said(&runs_with(Some("GLM 5.4"), None, false)), "Model: GLM 5.4");
        assert_eq!(said(&runs_with(None, None, true)), "Model and effort");
        assert_eq!(
            said(&runs_with(Some("GLM 5.4"), None, true)),
            "Model and effort: GLM 5.4"
        );
        assert_eq!(
            said(&runs_with(Some("GLM 5.4"), Some("High"), true)),
            "Model and effort: GLM 5.4, High"
        );
    }

    #[test]
    fn opens_search_directly_only_when_menu_would_hold_no_other_rows() {
        use vibest_api::types::SessionModelChoice;
        let offer = |id: usize, is_now: bool| Offer {
            name: format!("Model {id}"),
            provider: Some("local".into()),
            is_now,
            to: SessionModelChoice {
                provider_id: Some("local".into()),
                id: format!("m-{id}"),
                variant: None,
            },
        };
        let many = |has_now| Offers {
            models: (0..=FEW).map(|at| offer(at, has_now && at == 0)).collect(),
            efforts: vec![],
        };
        let runs = runs_with(None, None, false);
        assert!(opens_search_directly(&runs, &many(false)));
        assert!(!opens_search_directly(&runs, &many(true)));
        assert!(!opens_search_directly(
            &runs,
            &Offers {
                models: (0..FEW).map(|at| offer(at, false)).collect(),
                efforts: vec![],
            }
        ));
        assert!(!opens_search_directly(
            &runs,
            &Offers {
                efforts: vec![offer(99, false)],
                ..many(false)
            }
        ));
        assert!(!opens_search_directly(&Runs { is_kept: true, ..runs }, &many(false)));
    }
}
