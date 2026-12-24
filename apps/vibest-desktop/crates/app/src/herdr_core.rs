//! What a person does about herdr-core on this computer: they install it, start it or update it, with a button or with
//! the command beside it.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{WindowExt as _, h_flex};
use gpui_kit::{
    App, Div, Global, InteractiveElement as _, IntoElement, ParentElement, SharedString, Stateful,
    StatefulInteractiveElement, Styled, Window, div,
};

use crate::style::{INLINE_GAP, MONO, palette, scaled};
use crate::ui::live_terminal::{Cores, Refusal};
use crate::ui::overlay::machine::copy;
use crate::ui::overlay::toast;
use crate::ui::parts::{color, pill};

/// What helps when no herdr-core answers, or one that is too old.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fix {
    Install,
    Start,
    Update,
}

impl Fix {
    /// The command that does it.
    pub fn line(self) -> &'static str {
        match self {
            Self::Install => "curl -fsSL https://releases.herdr.dev/core/install.sh | sh",
            Self::Start => "hc server start",
            Self::Update => "hc update",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Install => "Install",
            Self::Start => "Start",
            Self::Update => "Update",
        }
    }

    fn doing(self) -> &'static str {
        match self {
            Self::Install => "Installing herdr-core…",
            Self::Start => "Starting herdr-core…",
            Self::Update => "Updating herdr-core. Its terminals keep running.",
        }
    }
}

/// One of them runs now.
struct Running;

impl Global for Running {}

/// Does it, and says which herdr-core runs then, or what stood in the way. The terminals look for their core themselves.
pub fn apply(fix: Fix, cores: &Cores, window: &mut Window, cx: &mut App) {
    let Some(shell) = cores.shell().filter(|_| !cx.has_global::<Running>()) else {
        return;
    };
    cx.set_global(Running);
    let doing = Notification::info(fix.doing()).autohide(false);
    window.push_notification(doing.id::<Running>(), cx);
    let cores = cores.clone();
    let run = async move {
        shell(fix.line())?;
        if fix == Fix::Install {
            shell(Fix::Start.line())?;
        }
        cores.ask_version().map_err(|refusal| refusal.why)
    };
    let done = window.spawn(cx, async move |cx| {
        let done = cx.background_executor().spawn(run).await;
        let _ = cx.update(|window, cx| {
            cx.remove_global::<Running>();
            window.remove_notification::<Running>(cx);
            match done {
                Ok(version) => {
                    window.remove_notification::<Fix>(cx);
                    toast::done(format!("herdr-core {version} is running"), window, cx);
                }
                Err(why) => {
                    let failed = format!("Couldn't {} herdr-core", fix.label().to_lowercase());
                    toast::failed(failed, why, window, cx);
                }
            }
        });
    });
    done.detach();
}

/// The button that does it; none where the window runs nothing.
pub fn button(fix: Fix, primary: bool, cores: &Cores, cx: &App) -> Option<Stateful<Div>> {
    cores.shell()?;
    let cores = cores.clone();
    let button = pill("fix-herdr-core", fix.label(), primary, false, cx);
    Some(button.on_click(move |_, window, cx| apply(fix, &cores, window, cx)))
}

/// The command, the button that runs it and one that copies it.
pub fn help(fix: Fix, cores: &Cores, cx: &App) -> Div {
    let line = div()
        .min_w_0()
        .font_family(MONO)
        .text_color(color(palette(cx).foreground))
        .child(fix.line());
    h_flex()
        .min_w_0()
        .flex_wrap()
        .gap(scaled(INLINE_GAP))
        .child(line)
        .children(button(fix, true, cores, cx).map(|button| button.test_support()))
        .child(copy("command", fix.line().into(), cx).test_support())
}

/// Says why something did not work, with what helps when it was for want of a herdr-core.
pub fn refused(title: impl Into<SharedString>, refusal: Refusal, cores: Cores, window: &mut Window, cx: &mut App) {
    let Some(fix) = refusal.fix else {
        return toast::failed(title, refusal.why, window, cx);
    };
    let note = Notification::error(refusal.why).title(title).autohide(false);
    let note = note.content(move |_, _, cx| {
        let help = help(fix, &cores, cx).id("refused");
        help.test_support().into_any_element()
    });
    window.push_notification(note.id::<Fix>(), cx);
}
