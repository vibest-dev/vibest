//! Devices that an invite code let connect to this environment, and the dialog that makes a QR code for a phone.

use rune::{Align, Cx, El, LiveRegion, Tx, WakeKey, col, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_api::types::{Device, DevicePage, DeviceRemoved, EnvironmentInvited};
use vibest_api::{Error, Older};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::library::local_days_since_with_next;
use vibest_state::model::{HERE_WITHIN, millis};
use vibest_ui::clock;
use vibest_ui::dialog::{Dialog, confirm};
use vibest_ui::icons;
use vibest_ui::messages;
use vibest_ui::parts::{pill, working_mark_in};
use vibest_ui::qr::Qr;
use vibest_ui::style::{INLINE_GAP, RADIUS_LG, SPACING_3, SPACING_4, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::rows::Row;
use crate::{Group, is_shown, machines};

const POLL_INTERVAL: f64 = 1.0;
const COPIED_FOR: f64 = 2.0;
const MINUTE_MS: i64 = 60_000;
const QR_SIZE: f32 = 228.0;
const CODE_HEIGHT: f32 = 268.0;

const POLL_WAKE: WakeKey = WakeKey::new(0x7669_6265_6465_7673);
const EXPIRE_WAKE: WakeKey = WakeKey::new(0x7669_6265_6465_7870);
const EXPIRE_WALL_WAKE: WakeKey = WakeKey::new(0x7669_6265_6477_616c);
const COPY_WAKE: WakeKey = WakeKey::new(0x7669_6265_6463_7079);

pub(crate) static DEVICES: Slot<Devices> = Slot::new();

#[derive(Default)]
pub(crate) struct Devices {
    watching: bool,
    listed: Vec<Device>,
    /// True when the local server answered `EndpointNotFound` (0.0.11 and older).
    unsupported: bool,
    reading: Option<Job<Result<DevicePage, Error>>>,
    next_read: Option<f64>,
    removing: Vec<Removing>,
    dialog_open: bool,
    dialog_was_open: bool,
    invite: Invite,
    copied_until: Option<f64>,
}

struct Removing {
    id: String,
    name: String,
    job: Job<Result<DeviceRemoved, Error>>,
}

#[derive(Default)]
enum Invite {
    #[default]
    None,
    Making {
        job: Job<Result<EnvironmentInvited, Error>>,
    },
    Ready(Code),
    Expired,
    Failed(String),
}

struct Code {
    url: String,
    qr: Qr,
    made_at: i64,
    expires_at: i64,
    expires_clock: f64,
    minutes_left: i64,
}

impl Code {
    fn from_invited(
        invited: EnvironmentInvited,
        now_clock: f64,
        now_ms: i64,
        known_used_at: i64,
    ) -> Result<Self, String> {
        let Some(url) = invited.url.filter(|url| !url.is_empty()) else {
            return Err(format!("Update Vibest on {HERE_WITHIN} to connect a phone."));
        };
        let Some(qr) = Qr::new(&url) else {
            return Err("Couldn't draw the QR code.".into());
        };
        let expires_at = millis(&invited.expires_at) as i64;
        let ttl_ms = expires_at.saturating_sub(now_ms);
        let expires_clock = now_clock + (ttl_ms as f64 / 1000.0);
        let minutes_left = minutes_from_ms(ttl_ms.max(1));
        Ok(Self {
            url,
            qr,
            made_at: now_ms.max(known_used_at),
            expires_at,
            expires_clock,
            minutes_left,
        })
    }

    fn remaining_ms(&self, now_clock: f64, now_ms: i64) -> i64 {
        let by_wall = self.expires_at.saturating_sub(now_ms);
        let by_clock = ((self.expires_clock - now_clock) * 1000.0).ceil() as i64;
        by_wall.min(by_clock)
    }
}

fn minutes_from_ms(remaining_ms: i64) -> i64 {
    remaining_ms.saturating_add(MINUTE_MS - 1) / MINUTE_MS
}

/// The Devices group under Environments; hidden when the server does not know `device.list`.
pub(crate) fn group(app: &App, k: &Kit) -> Option<Group> {
    let devices = &app[&DEVICES];
    if devices.unsupported {
        return None;
    }
    let now_ms = clock::now(app);
    let mut rows: Vec<Row> = devices
        .listed
        .iter()
        .map(|device| device_row(app, devices, device, now_ms, k))
        .collect();
    let connect = pill("Connect…", false).on_press(open).build(k).key("connect-phone");
    let add = Row::own("a-phone", "A phone or tablet", connect).about("Scan a code with the Vibest app on it.");
    rows.push(add);
    Some(("Devices", rows))
}

fn device_row(app: &App, devices: &Devices, device: &Device, now_ms: i64, k: &Kit) -> Row {
    let id = device.device_id.to_string();
    let name = device.name.clone();
    let is_removing = devices.removing.iter().any(|each| each.id == id);
    let target = (id.clone(), name.clone());
    let remove = pill("Remove", false)
        .disabled(is_removing)
        .on_press(move |app: &mut App| ask_remove(app, target.clone()))
        .build(k)
        .key(format!("remove-device-{id}"))
        .label(format!("Remove {name}"));
    let (status, next) = device_status_with_next(device, now_ms);
    clock::note_change(app, next);
    Row::own(format!("device-{id}"), &name, remove).about(status)
}

fn device_status_with_next(device: &Device, now_ms: i64) -> (String, Option<i64>) {
    if device.connected {
        return ("Connected".into(), None);
    }
    let Some(used_at) = device.used_at.as_ref().map(|at| millis(at) as i64) else {
        return ("Not connected".into(), None);
    };
    match local_days_since_with_next(used_at, now_ms) {
        Some((days, next)) => (
            match days {
                days if days <= 0 => "Last used today".into(),
                1 => "Last used yesterday".into(),
                days => format!("Last used {days} days ago"),
            },
            next,
        ),
        None => ("Not connected".into(), None),
    }
}

#[cfg(test)]
fn device_status(device: &Device, now_ms: i64) -> String {
    device_status_with_next(device, now_ms).0
}

fn ask_remove(app: &mut App, (id, name): (String, String)) {
    let title = format!("Remove {name}?");
    let words = "Its connection ends at once. To come back it needs a new code.";
    confirm(app, title, words, "Remove", move |app, _| {
        let (client, device) = (app[&STORE].client().clone(), id.clone());
        let job = app[&STORE]
            .work()
            .start(async move { client.device_remove(&device).await });
        app[&DEVICES].removing.push(Removing { id, name, job });
    });
}

/// Opens the "Connect a phone" dialog, reusing a still-valid unused code if one is kept.
pub(crate) fn open(app: &mut App, tx: &mut Tx) {
    let (now_clock, now_ms) = (tx.clock(), tx.unix_ms());
    let reuse = match &mut app[&DEVICES].invite {
        Invite::Ready(code) => {
            let rem = code.remaining_ms(now_clock, now_ms);
            if rem > 0 {
                code.minutes_left = minutes_from_ms(rem);
                true
            } else {
                false
            }
        }
        Invite::Making { .. } => true,
        Invite::None | Invite::Expired | Invite::Failed(_) => false,
    };
    if !reuse {
        make_code(app);
    }
    let start_watching = {
        let devices = &mut app[&DEVICES];
        devices.dialog_open = true;
        devices.dialog_was_open = true;
        devices.copied_until = None;
        if let Invite::Ready(code) = &devices.invite {
            arm_expiry_wakes(code.remaining_ms(now_clock, now_ms), now_clock, now_ms, tx);
        }
        if !devices.watching {
            devices.watching = true;
            devices.unsupported = false;
            devices.next_read = None;
            true
        } else {
            false
        }
    };
    if start_watching {
        read_devices(app);
    }
}

fn close(app: &mut App) {
    let devices = &mut app[&DEVICES];
    devices.dialog_open = false;
    devices.copied_until = None;
}

fn new_code(app: &mut App) {
    app[&DEVICES].copied_until = None;
    make_code(app);
}

fn make_code(app: &mut App) {
    let client = app[&STORE].client().clone();
    let job = app[&STORE]
        .work()
        .start(async move { client.environment_invite().await });
    app[&DEVICES].invite = Invite::Making { job };
}

fn read_devices(app: &mut App) {
    let client = app[&STORE].client().clone();
    let job = app[&STORE].work().start(async move { client.device_list().await });
    app[&DEVICES].reading = Some(job);
}

fn copy_link(app: &mut App, tx: &mut Tx) {
    let url = match &app[&DEVICES].invite {
        Invite::Ready(code) => code.url.clone(),
        _ => return,
    };
    tx.copy(url.as_str());
    let until = tx.clock() + COPIED_FOR;
    app[&DEVICES].copied_until = Some(until);
    tx.wake_at_key(COPY_WAKE, until);
}

fn cancel_dialog_wakes(tx: &mut Tx) {
    tx.cancel_wake(EXPIRE_WAKE);
    tx.cancel_wake(EXPIRE_WALL_WAKE);
    tx.cancel_wake(COPY_WAKE);
}

fn arm_expiry_wakes(remaining_ms: i64, now_clock: f64, now_ms: i64, tx: &mut Tx) {
    if remaining_ms <= 0 {
        tx.cancel_wake(EXPIRE_WAKE);
        tx.cancel_wake(EXPIRE_WALL_WAKE);
        return;
    }
    let mins = minutes_from_ms(remaining_ms);
    let wait_ms = remaining_ms.saturating_sub((mins - 1).saturating_mul(MINUTE_MS)).max(1);
    tx.wake_at_key(EXPIRE_WAKE, now_clock + (wait_ms as f64 / 1000.0));
    tx.wake_at_unix_key(EXPIRE_WALL_WAKE, now_ms.saturating_add(wait_ms));
}

fn should_watch(app: &App) -> bool {
    app[&STORE].visible() && (is_shown(app, machines::NAME) || app[&DEVICES].dialog_open)
}

fn max_used_at(devices: &[Device]) -> i64 {
    devices
        .iter()
        .filter_map(|device| device.used_at.as_ref().map(|at| millis(at) as i64))
        .max()
        .unwrap_or(0)
}

/// The device that redeemed an invite code made at `made_at`, if any.
fn connected_by_code(devices: &[Device], made_at: i64) -> Option<&Device> {
    devices
        .iter()
        .filter_map(|device| {
            let used_at = device.used_at.as_ref().map(|at| millis(at) as i64)?;
            (used_at > made_at).then_some((used_at, device))
        })
        .max_by_key(|(used_at, _)| *used_at)
        .map(|(_, device)| device)
}

fn dialog_words(app: &App) -> String {
    let peers: Vec<&str> = app[&STORE]
        .snapshot()
        .state
        .environments
        .iter()
        .map(|env| env.name.as_str())
        .collect();
    format_dialog_words(HERE_WITHIN, &peers)
}

fn format_dialog_words(here: &str, peers: &[&str]) -> String {
    let mut names = Vec::with_capacity(1 + peers.len());
    names.push(here);
    names.extend_from_slice(peers);
    let places = match names.as_slice() {
        [only] => (*only).to_string(),
        [head @ .., last] => format!("{} and {last}", head.join(", ")),
        [] => here.to_string(),
    };
    format!("Scan the code with the Vibest app. The phone can then read and steer your agents on {places}.")
}

pub(crate) fn poll(app: &mut App, now_clock: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    let now_ms = tx.unix_ms();

    let watching = should_watch(app);
    if app[&DEVICES].watching != watching {
        let needs_read = {
            let devices = &mut app[&DEVICES];
            devices.watching = watching;
            if watching {
                devices.unsupported = false;
                devices.next_read = None;
                if devices.dialog_open
                    && let Invite::Ready(code) = &devices.invite
                {
                    arm_expiry_wakes(code.remaining_ms(now_clock, now_ms), now_clock, now_ms, tx);
                }
                devices.reading.is_none()
            } else {
                devices.reading = None;
                devices.next_read = None;
                devices.copied_until = None;
                tx.cancel_wake(POLL_WAKE);
                cancel_dialog_wakes(tx);
                false
            }
        };
        if needs_read {
            read_devices(app);
        }
        has_changed = true;
    }

    let dialog_open = app[&DEVICES].dialog_open;
    if app[&DEVICES].dialog_was_open != dialog_open {
        app[&DEVICES].dialog_was_open = dialog_open;
        if !dialog_open {
            cancel_dialog_wakes(tx);
        }
    }

    if app[&DEVICES].copied_until.is_some_and(|until| until <= now_clock) {
        app[&DEVICES].copied_until = None;
        tx.cancel_wake(COPY_WAKE);
        has_changed = true;
    }

    let invite_ready = matches!(&app[&DEVICES].invite, Invite::Making { job } if job.is_ready());
    if invite_ready {
        let previous = std::mem::replace(&mut app[&DEVICES].invite, Invite::None);
        if let Invite::Making { mut job } = previous {
            let dialog_open = app[&DEVICES].dialog_open;
            let known_used_at = max_used_at(&app[&DEVICES].listed);
            let next = match job.take() {
                Some(Ok(invited)) => match Code::from_invited(invited, now_clock, now_ms, known_used_at) {
                    Ok(code) => {
                        let rem = code.remaining_ms(now_clock, now_ms);
                        if rem <= 0 {
                            Invite::Expired
                        } else {
                            if dialog_open {
                                arm_expiry_wakes(rem, now_clock, now_ms, tx);
                            }
                            Invite::Ready(code)
                        }
                    }
                    Err(why) if dialog_open => Invite::Failed(why),
                    Err(_) => Invite::None,
                },
                Some(Err(error)) if dialog_open => Invite::Failed(error.message()),
                Some(Err(_)) | None => Invite::None,
            };
            app[&DEVICES].invite = next;
            has_changed = true;
        }
    }

    if let Invite::Ready(code) = &app[&DEVICES].invite {
        let rem = code.remaining_ms(now_clock, now_ms);
        if rem <= 0 {
            app[&DEVICES].invite = Invite::Expired;
            app[&DEVICES].copied_until = None;
            cancel_dialog_wakes(tx);
            has_changed = true;
        } else {
            let mins = minutes_from_ms(rem);
            if mins != code.minutes_left {
                if let Invite::Ready(code) = &mut app[&DEVICES].invite {
                    code.minutes_left = mins;
                }
                if app[&DEVICES].dialog_open {
                    arm_expiry_wakes(rem, now_clock, now_ms, tx);
                }
                has_changed = true;
            }
        }
    }

    while let Some(at) = app[&DEVICES].removing.iter().position(|each| each.job.is_ready()) {
        let Removing { name, mut job, .. } = app[&DEVICES].removing.swap_remove(at);
        match job.take() {
            Some(Ok(_)) => {
                app[&DEVICES].next_read = None;
                read_devices(app);
            }
            Some(Err(error)) => messages::failed(app, format!("Couldn't remove {name}"), error.message(), tx),
            None => {}
        }
        has_changed = true;
    }

    if app[&DEVICES].reading.as_ref().is_some_and(Job::is_ready) {
        let result = app[&DEVICES].reading.take().and_then(|mut job| job.take());
        if let Some(result) = result {
            match result {
                Ok(page) => {
                    let connected_name = match &app[&DEVICES].invite {
                        Invite::Ready(code) => {
                            connected_by_code(&page.data, code.made_at).map(|device| device.name.clone())
                        }
                        _ => None,
                    };
                    let list_changed = app[&DEVICES].listed != page.data || app[&DEVICES].unsupported;
                    let mut announced = None;
                    {
                        let devices = &mut app[&DEVICES];
                        devices.unsupported = false;
                        devices.listed = page.data;
                        if let Some(name) = connected_name {
                            devices.invite = Invite::None;
                            devices.copied_until = None;
                            cancel_dialog_wakes(tx);
                            if devices.dialog_open {
                                devices.dialog_open = false;
                                devices.dialog_was_open = false;
                                announced = Some(name);
                            }
                        }
                    }
                    if let Some(name) = announced {
                        clock::set_now(app, now_ms);
                        messages::done(app, format!("{name} is connected"), tx);
                        has_changed = true;
                    } else if list_changed {
                        clock::set_now(app, now_ms);
                        has_changed = true;
                    }
                    let still_watching = should_watch(app);
                    if still_watching {
                        let due = now_clock + POLL_INTERVAL;
                        app[&DEVICES].next_read = Some(due);
                        tx.wake_at_key(POLL_WAKE, due);
                    } else {
                        app[&DEVICES].watching = false;
                        app[&DEVICES].next_read = None;
                        tx.cancel_wake(POLL_WAKE);
                    }
                }
                Err(error) if error.unknown_to() == Some(Older::Here) => {
                    let devices = &mut app[&DEVICES];
                    devices.unsupported = true;
                    devices.listed.clear();
                    devices.next_read = None;
                    tx.cancel_wake(POLL_WAKE);
                    has_changed = true;
                }
                Err(_) => {
                    if should_watch(app) {
                        let due = now_clock + POLL_INTERVAL;
                        app[&DEVICES].next_read = Some(due);
                        tx.wake_at_key(POLL_WAKE, due);
                    }
                }
            }
        }
    } else if should_watch(app)
        && !app[&DEVICES].unsupported
        && app[&DEVICES].reading.is_none()
        && app[&DEVICES].next_read.is_some_and(|due| now_clock >= due)
    {
        app[&DEVICES].next_read = None;
        read_devices(app);
    }

    has_changed
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let devices = &app[&DEVICES];
    if !devices.dialog_open {
        return;
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let words = dialog_words(app);
    let body = match &devices.invite {
        Invite::Ready(code) => {
            let copied = devices.copied_until.is_some();
            let (label, glyph) = match copied {
                true => ("Copied", &icons::CHECK),
                false => ("Copy link", &icons::FILES),
            };
            let copy = pill(label, false)
                .icon(glyph)
                .on_press(copy_link)
                .build(&k)
                .key("phone-copy-link");
            let under = row()
                .w_full()
                .center_y()
                .justify_between()
                .gap(INLINE_GAP)
                .child(
                    text(format!("Works once · {} min left", code.minutes_left))
                        .font(TEXT_XS)
                        .color(p.muted_foreground),
                )
                .child(copy);
            col()
                .key("phone-code")
                .w_full()
                .h(CODE_HEIGHT)
                .items_center()
                .justify_between()
                .child(code.qr.view(QR_SIZE).key("phone-qr"))
                .child(under)
        }
        Invite::Expired => {
            let fresh = pill("New code", true)
                .on_press(new_code)
                .build(&k)
                .key("phone-new-code");
            col()
                .key("phone-expired")
                .w_full()
                .h(CODE_HEIGHT)
                .radius(RADIUS_LG)
                .fill(p.accent)
                .center()
                .gap(SPACING_3)
                .px(SPACING_4)
                .child(text("This code has run out.").font(TEXT_SM).color(p.muted_foreground))
                .child(fresh)
        }
        Invite::Failed(why) => {
            let retry = pill("Try again", true)
                .on_press(new_code)
                .build(&k)
                .key("phone-try-again");
            col()
                .key("phone-failed")
                .w_full()
                .h(CODE_HEIGHT)
                .radius(RADIUS_LG)
                .fill(p.accent)
                .center()
                .gap(SPACING_3)
                .px(SPACING_4)
                .child(
                    text(why.as_str())
                        .font(TEXT_SM)
                        .color(p.destructive_foreground)
                        .wrap_anywhere()
                        .align(Align::Center)
                        .w_full()
                        .live_region(LiveRegion::Assertive)
                        .key("phone-invite-error"),
                )
                .child(retry)
        }
        Invite::Making { .. } | Invite::None => col()
            .key("phone-making")
            .w_full()
            .h(CODE_HEIGHT)
            .radius(RADIUS_LG)
            .fill(p.accent)
            .center()
            .px(SPACING_4)
            .child(
                row()
                    .center_y()
                    .gap(INLINE_GAP)
                    .child(working_mark_in(p.muted_foreground))
                    .child(text("Making the code…").font(TEXT_SM).color(p.muted_foreground)),
            ),
    };
    let dialog = Dialog {
        key: "connect-phone",
        title: "Connect a phone",
        words: Some(&words),
        parts: vec![body],
        yes: None,
        no: Some("Cancel"),
        is_alert: false,
        close,
    };
    dialog.draw(cx, over);
}

#[cfg(test)]
mod tests;
