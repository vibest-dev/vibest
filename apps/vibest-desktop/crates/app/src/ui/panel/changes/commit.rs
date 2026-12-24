//! The commit box of the Changes page: what is staged goes into the commit, or everything when nothing is.

use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{Escape, InputEvent, Textarea, TextareaState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Entity, InteractiveElement as _, IntoElement as _, ParentElement as _,
    SharedString, StatefulInteractiveElement as _, Styled as _, Task, Window, div,
};
use vibest_state::changes::{FileStatus, GroupKind};
use vibest_state::model::ThemeColor;

use super::Changes;
use super::read::Read;
use crate::exec::{Command, Exec};
use crate::style::{
    BODY, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, color, palette, scaled, themed,
};
use crate::ui::overlay::toast;
use crate::ui::parts::pill;

/// The checks a repository runs before a commit take their time.
const LIMIT: Duration = Duration::from_secs(600);
const MAX_PROBLEM: f32 = 160.;

pub(super) struct Commit {
    message: Entity<TextareaState>,
    running: Option<Task<()>>,
    /// Why the last one failed.
    problem: Option<SharedString>,
}

impl Commit {
    pub(super) fn new(window: &mut Window, cx: &mut Context<Changes>) -> Self {
        let message = cx.new(|cx| {
            TextareaState::new(window, cx)
                .placeholder("Commit message")
                .auto_grow(1, 8)
                .submit_on_enter(true)
        });
        cx.subscribe_in(
            &message,
            window,
            |changes: &mut Changes, _, event: &InputEvent, window, cx| match event {
                InputEvent::Change => cx.notify(),
                InputEvent::PressEnter { shift: false, .. } => changes.commit(window, cx),
                _ => {}
            },
        )
        .detach();
        Self {
            message,
            running: None,
            problem: None,
        }
    }

    /// Another worktree is on screen: what is typed stays, and why the last commit failed goes.
    pub(super) fn moved(&mut self) {
        self.problem = None;
    }
}

/// How many files go into the commit, and whether they are staged already. None when there is nothing to commit, or no
/// folder to do it in.
fn picked(read: &Read) -> Option<(usize, bool)> {
    let count = |kind: GroupKind| {
        let group = read.groups.iter().find(|group| group.kind == kind);
        group.map_or(0, |group| group.files.len())
    };
    let found = match (count(GroupKind::Staged), count(GroupKind::Unstaged)) {
        (0, 0) => None,
        (0, all) => Some((all, false)),
        (staged, _) => Some((staged, true)),
    };
    found.filter(|_| read.branch.reference.is_none())
}

impl Changes {
    fn commit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let message = self.commit.message.read(cx).value();
        let Some(read) = &self.read else { return };
        let Some((_, staged)) = picked(read).filter(|_| self.commit.running.is_none() && !message.trim().is_empty())
        else {
            return;
        };
        // Git refuses to commit files with conflicts, and names them. Staging them would say that they are solved.
        let mut files = read.groups.iter().flat_map(|group| &group.files);
        let conflicts = files.any(|file| file.status == FileStatus::Conflicted);
        let done = commit(
            self.exec.clone(),
            read.on.clone(),
            read.branch.path.clone(),
            !staged && !conflicts,
            message.trim().to_string(),
        );
        self.commit.problem = None;
        self.commit.running = Some(cx.spawn_in(window, async move |this, cx| {
            let done = done.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.commit.running = None;
                match done {
                    Ok(()) => {
                        this.commit.message.update(cx, |field, cx| {
                            if field.value() == message {
                                field.set_value("", window, cx);
                            }
                        });
                        toast::done("Committed", window, cx);
                    }
                    Err(why) => this.commit.problem = Some(format!("Commit failed: {}", why.trim()).into()),
                }
                this.follow(window, cx);
                cx.notify();
            });
        }));
        cx.notify();
    }

    /// The message and the button; None without anything to commit.
    pub(super) fn commit_bar(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (count, staged) = picked(self.read.as_ref()?)?;
        let p = palette(cx);
        let runs = self.commit.running.is_some();
        let idle = runs || self.commit.message.read(cx).value().trim().is_empty();
        let label = match (runs, staged) {
            (true, _) => "Committing…".to_string(),
            (false, true) => format!("Commit {count} staged"),
            (false, false) => format!("Commit all {count}"),
        };
        let problem = self.commit.problem.clone().map(|problem| {
            div()
                .id("commit-problem")
                .max_h(scaled(MAX_PROBLEM))
                .overflow_y_scroll()
                .text_size(scaled(META))
                .text_color(themed(ThemeColor::Ansi1, p))
                .child(problem)
                .test_support()
        });
        let field = div()
            .id("commit-message")
            .flex_1()
            .min_w_0()
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .px(scaled(CONTROL_INSET_X))
            .on_action(cx.listener(|this, _: &Escape, window, cx| this.cursor.focus.focus(window, cx)))
            .child(
                Textarea::new(&self.commit.message)
                    .appearance(false)
                    .bordered(false)
                    .aria_label("Commit message")
                    .text_size(scaled(BODY)),
            )
            .test_support();
        let button = pill("commit", label, true, idle, cx)
            .when(!idle, |button| {
                button.on_click(cx.listener(|this, _, window, cx| this.commit(window, cx)))
            })
            .test_support();
        let bar = v_flex()
            .flex_none()
            .gap(scaled(INLINE_GAP_TIGHT))
            .px(scaled(EDGE))
            .py(scaled(INLINE_GAP_TIGHT))
            .border_t_1()
            .border_color(color(p.border))
            .children(problem)
            .child(h_flex().gap(scaled(INLINE_GAP)).child(field).child(button));
        Some(bar.into_any_element())
    }
}

/// Makes the commit, or tells what git says against it.
async fn commit(exec: Exec, on: Option<String>, folder: String, all: bool, message: String) -> Result<(), String> {
    let message = format!("--message={message}");
    let steps = [
        all.then_some(vec!["git", "add", "--all"]),
        Some(vec!["git", "commit", &message]),
    ];
    for argv in steps.into_iter().flatten() {
        let mut command = Command::new(on.as_deref(), Some(&folder), &argv);
        command.limit = LIMIT;
        let output = exec.run(command).await?;
        if !output.ok() {
            let said = output.text();
            return Err(if output.stderr.trim().is_empty() {
                said
            } else {
                output.stderr
            });
        }
    }
    Ok(())
}
