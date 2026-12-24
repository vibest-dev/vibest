//! What the agent asks and waits for, on top of the dock: whether a tool may run, questions, or a plan. The answers are
//! the ones the harness offers, in its words and order. A yes is always meant: the card has the keyboard only when the
//! person goes there, with Tab from the field or a click.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::diff::DiffState;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::questionnaire::{
    Questionnaire, QuestionnaireActions, QuestionnaireChoice, QuestionnaireChoiceDefinition, QuestionnaireChoices,
    QuestionnaireEvent, QuestionnaireInput, QuestionnaireInputDefinition, QuestionnaireItem,
    QuestionnaireItemDefinition, QuestionnaireNext, QuestionnairePrevious, QuestionnaireShortcutMode,
    QuestionnaireState, QuestionnaireSubmit, QuestionnaireTitle,
};
use gpui_kit::component::text::TextView;
use gpui_kit::component::{Sizable as _, WindowExt as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FocusHandle, Focusable as _, FontWeight,
    InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Render, SharedString, StatefulInteractiveElement,
    Styled, Window, div, px,
};
use vibest_api::types::{
    SessionAsked as Asked, SessionPermissionRequest, SessionPermissionRequestKind as ToolKind, SessionPlanRequest,
    SessionQuestionRequest, SessionRequest, SessionRequestAnswer as Answer, SessionRequestAnswerChoices,
    SessionRequestAnswerChoicesType, SessionRequestAnswerOption, SessionRequestAnswerOptionType,
    SessionRequestOption as Offer, SessionRequestOptionEffect as Effect, SessionRequestQuestion as Question,
};

use super::step::{code, patch, patched};
use crate::conversation::Conversation;
use crate::glass;
use crate::style::{CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, palette, scaled};
use crate::theme::Palette;
use crate::ui::parts::{color, icon, id};

/// The lines of a plan the dock shows after its title.
const PLAN_LINES: usize = 3;
const PLAN_WIDTH: f32 = 720.;
const PLAN_HEIGHT: f32 = 560.;

pub struct RequestCard {
    conversation: Entity<Conversation>,
    request: SessionRequest,
    focus: FocusHandle,
    /// What the agent should do instead, sent with a no.
    instead: Entity<InputState>,
    questions: Option<Entity<QuestionnaireState>>,
    /// The patch of an edit that asks.
    diff: Option<Entity<DiffState>>,
}

impl RequestCard {
    pub fn new(
        conversation: Entity<Conversation>,
        request: SessionRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let says = match request.asked {
            Asked::PlanRequest(_) => "Or say what to change",
            _ => "Or tell the agent what to do instead",
        };
        let instead = cx.new(|cx| InputState::new(window, cx).placeholder(says));
        cx.subscribe(&instead, |this, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.deny(cx);
            }
        })
        .detach();
        let questions = match &request.asked {
            Asked::QuestionRequest(SessionQuestionRequest { questions, .. }) => {
                Some(questionnaire(questions, window, cx))
            }
            _ => None,
        };
        if let Some(questions) = &questions {
            cx.subscribe(questions, |this, _, event: &QuestionnaireEvent, cx| {
                let QuestionnaireEvent::Submit(submission) = event else {
                    return;
                };
                let choices = submission.items().iter().map(|item| {
                    let answer = item.answer();
                    let own = answer.freeform().map(ToString::to_string);
                    answer
                        .choices()
                        .iter()
                        .map(ToString::to_string)
                        .chain(own)
                        .collect::<Vec<_>>()
                });
                let choices = SessionRequestAnswerChoices {
                    choices: choices.collect(),
                    type_: SessionRequestAnswerChoicesType::Choices,
                };
                this.answer(Answer::Choices(choices), cx);
            })
            .detach();
        }
        let diff = match &request.asked {
            Asked::PermissionRequest(SessionPermissionRequest {
                kind: ToolKind::Edit,
                detail,
                ..
            }) => patch(detail, cx),
            _ => None,
        };
        Self {
            conversation,
            request,
            focus: cx.focus_handle(),
            instead,
            questions,
            diff,
        }
    }

    pub fn id(&self) -> &str {
        &self.request.request_id
    }

    pub fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.focus.contains_focused(window, cx)
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        match &self.questions {
            Some(questions) => {
                questions.update(cx, |questions, cx| questions.focus_current_item(window, cx));
            }
            None => self.focus.focus(window, cx),
        }
    }

    fn offers(&self) -> &[Offer] {
        match &self.request.asked {
            Asked::PermissionRequest(SessionPermissionRequest { options, .. })
            | Asked::PlanRequest(SessionPlanRequest { options, .. }) => options,
            Asked::QuestionRequest(_) => &[],
        }
    }

    /// Takes an offer. A no takes along what the person wrote instead.
    fn take(&mut self, option_id: String, cx: &mut Context<Self>) {
        let offer = self.offers().iter().find(|offer| offer.option_id == option_id);
        let denies = offer.is_some_and(|offer| matches!(offer.effect, Effect::Deny));
        let instead = self.instead.read(cx).value().trim().to_string();
        let text = (denies && !instead.is_empty()).then_some(instead);
        let type_ = SessionRequestAnswerOptionType::Option;
        self.answer(
            Answer::Option(SessionRequestAnswerOption { option_id, text, type_ }),
            cx,
        );
    }

    fn deny(&mut self, cx: &mut Context<Self>) {
        let no = self.offers().iter().find(|offer| matches!(offer.effect, Effect::Deny));
        if let Some(no) = no.map(|offer| offer.option_id.clone()) {
            self.take(no, cx);
        }
    }

    fn answer(&self, answer: Answer, cx: &mut Context<Self>) {
        let id = self.request.request_id.clone();
        self.conversation
            .update(cx, |conversation, cx| conversation.answer(&id, answer, cx));
    }

    /// 1 to 9 take an offer, and Enter the narrowest yes.
    fn key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let keystroke = &event.keystroke;
        if keystroke.modifiers.modified() || self.instead.focus_handle(cx).is_focused(window) {
            return;
        }
        let offers = self.offers();
        let taken = match keystroke.key.as_str() {
            "enter" => offers.iter().find(|offer| matches!(offer.effect, Effect::Allow)),
            key => key.parse::<usize>().ok().and_then(|n| offers.get(n.checked_sub(1)?)),
        };
        if let Some(option_id) = taken.map(|offer| offer.option_id.clone()) {
            cx.stop_propagation();
            self.take(option_id, cx);
        }
    }

    /// The offers as buttons; the narrowest yes is the solid one.
    fn offered(&self, options: &[Offer], cx: &Context<Self>) -> impl IntoElement {
        let solid = options.iter().position(|offer| matches!(offer.effect, Effect::Allow));
        let buttons = options.iter().enumerate().map(|(at, offer)| {
            let button = Button::new(id(format!("request-option-{}", offer.option_id)))
                .small()
                .label(offer.label.clone());
            let button = match Some(at) == solid {
                true => button.primary(),
                false => button.outline(),
            };
            let option_id = offer.option_id.clone();
            button.on_click(cx.listener(move |this, _, _, cx| this.take(option_id.clone(), cx)))
        });
        h_flex().flex_wrap().gap(scaled(INLINE_GAP_TIGHT)).children(buttons)
    }

    fn permission(
        &self,
        kind: ToolKind,
        title: &str,
        detail: &str,
        facts: &[String],
        options: &[Offer],
        cx: &Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let shown = match &self.diff {
            Some(diff) => patched(diff, detail, p),
            None => code("request", None, detail, p),
        };
        // The title is whole, also a long path: it wraps.
        let head = h_flex()
            .items_start()
            .gap(scaled(INLINE_GAP))
            .child(icon(glyph(kind), INLINE_ICON).text_color(color(p.blocked)))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .font_weight(FontWeight::MEDIUM)
                    .child(title.to_string()),
            );
        v_flex()
            .gap(scaled(INLINE_GAP))
            .child(head)
            .when(!detail.is_empty(), |el| el.child(shown))
            .children(told(facts, p))
            .child(self.offered(options, cx))
            .child(Input::new(&self.instead).small())
            .into_any_element()
    }

    fn questions(&self, questions: &[Question], cx: &Context<Self>) -> AnyElement {
        let Some(state) = &self.questions else {
            return div().into_any_element();
        };
        let p = palette(cx);
        let items = questions.iter().enumerate().map(|(at, question)| {
            let name = format!("q{at}");
            let choices = question
                .options
                .iter()
                .map(|choice| QuestionnaireChoice::new(state, name.clone(), choice.label.clone()));
            let header = question
                .header
                .clone()
                .map(|header| div().text_size(scaled(META)).text_color(color(p.muted)).child(header));
            QuestionnaireItem::new(state, name.clone())
                .children(header)
                .child(QuestionnaireTitle::new(state, name.clone()))
                .child(QuestionnaireChoices::new(state, name.clone()).children(choices))
                .child(QuestionnaireInput::new(state, name))
        });
        let actions = QuestionnaireActions::new(state)
            .child(QuestionnairePrevious::new(state))
            .child(QuestionnaireNext::new(state))
            .child(QuestionnaireSubmit::new(state));
        Questionnaire::new(state)
            .small()
            .children(items)
            .child(actions)
            .into_any_element()
    }

    fn plan(&self, plan: &str, facts: &[String], options: &[Offer], cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let mut lines = plan.lines().map(str::trim).filter(|line| !line.is_empty());
        let title = lines
            .next()
            .unwrap_or_default()
            .trim_start_matches('#')
            .trim()
            .to_string();
        let first: Vec<_> = lines.take(PLAN_LINES).collect();
        let whole = SharedString::from(plan.to_string());
        let read = Button::new("request-read-plan")
            .small()
            .ghost()
            .label("Read plan")
            .on_click(move |_, window, cx| read_plan(whole.clone(), window, cx));
        v_flex()
            .gap(scaled(INLINE_GAP))
            .child(div().font_weight(FontWeight::MEDIUM).child(title))
            .child(div().text_color(color(p.muted)).child(first.join("\n")))
            .children(told(facts, p))
            .child(
                h_flex()
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .child(read)
                    .child(self.offered(options, cx)),
            )
            .child(Input::new(&self.instead).small())
            .into_any_element()
    }
}

/// What else a yes allows, a line each.
fn told(facts: &[String], p: &Palette) -> Option<Div> {
    let lines = facts.iter().map(|fact| div().child(fact.clone()));
    let told = v_flex()
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .children(lines);
    (!facts.is_empty()).then_some(told)
}

impl Render for RequestCard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let open = self.conversation.read(cx).requests().len();
        let hint = match self.has_focus(window, cx) {
            true => "Escape to write",
            false => "Tab to answer",
        };
        let top = h_flex()
            .justify_between()
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .child(div().children((open > 1).then(|| format!("1 of {open}"))))
            .child(div().id("request-hint").child(hint).test_support());
        let body = match &self.request.asked {
            Asked::PermissionRequest(SessionPermissionRequest {
                kind,
                title,
                detail,
                facts,
                options,
                ..
            }) => self.permission(*kind, title, detail, facts, options, cx),
            Asked::QuestionRequest(SessionQuestionRequest { questions, .. }) => self.questions(questions, cx),
            Asked::PlanRequest(SessionPlanRequest {
                plan, facts, options, ..
            }) => self.plan(plan, facts, options, cx),
        };
        v_flex()
            .id("chat-request")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .w_full()
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP))
            .child(top)
            .child(body)
            .test_support()
    }
}

/// The questions of a request, a page for each, with a line for the person's own answer.
fn questionnaire(
    questions: &[Question],
    window: &mut Window,
    cx: &mut Context<RequestCard>,
) -> Entity<QuestionnaireState> {
    let items: Vec<_> = questions
        .iter()
        .enumerate()
        .map(|(at, question)| {
            let own = cx.new(|cx| InputState::new(window, cx).placeholder("Or in your own words"));
            let choices = question.options.iter().map(|choice| {
                let one = QuestionnaireChoiceDefinition::new(choice.label.clone(), choice.label.clone());
                match &choice.description {
                    Some(description) => one.with_description(description.clone()),
                    None => one,
                }
            });
            QuestionnaireItemDefinition::new(format!("q{at}"), question.question.clone())
                .with_multiple(question.multiple)
                .with_choices(choices)
                .with_input(QuestionnaireInputDefinition::new(own, "Your own answer"))
        })
        .collect();
    cx.new(|cx| {
        let questions = QuestionnaireState::new(items, cx).expect("the choices of a question differ");
        questions.with_shortcuts(QuestionnaireShortcutMode::Numbers)
    })
}

/// The whole plan over the conversation, as formatted text.
fn read_plan(plan: SharedString, window: &mut Window, cx: &mut App) {
    window.open_dialog(cx, move |dialog, _, cx| {
        let text = div()
            .id("chat-plan")
            .max_h(scaled(PLAN_HEIGHT))
            .overflow_y_scroll()
            .child(TextView::markdown("chat-plan-text", plan.clone()).selectable(true));
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(px(PLAN_WIDTH))
            .title("Plan")
            .child(text)
    });
}

fn glyph(kind: ToolKind) -> &'static str {
    match kind {
        ToolKind::Command => "terminal",
        ToolKind::Edit => "square-pen",
        ToolKind::Read => "file-text",
        ToolKind::Search => "search",
        ToolKind::Web => "mods/chat/globe.svg",
        ToolKind::Agent | ToolKind::Other => "mods/chat/wrench.svg",
    }
}
