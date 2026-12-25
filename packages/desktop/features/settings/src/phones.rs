//! The Phones page: a code that signs a phone in, those that are signed in, and what this computer lacks for it.
//! vibestd makes the code and says what is missing.

use qrcodegen::{QrCode, QrCodeEcc};
use rune::{Color, El, Shape, Tx, WakeKey, el, row};
use rune_kit::Kit;
use vibest_api::Error;
use vibest_api::types::{DeviceInfo, DeviceInvite};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::devices::{Help, about, help};
use vibest_state::model::millis;
use vibest_ui::dialog::confirm;
use vibest_ui::feedback::copy_button;
use vibest_ui::messages;
use vibest_ui::parts::pill;
use vibest_ui::style::{INLINE_GAP, RADIUS};

use crate::machines::command;
use crate::rows::Row;
use crate::{Group, is_shown};

pub const NAME: &str = "Phones";

/// So many seconds after a look at the list the next one follows while a code is shown.
const AGAIN: f64 = 2.0;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_7068_6f6e);
/// About as wide as a code is, with its white edge.
const CODE: f32 = 200.0;
/// A reader wants a white edge of so many squares.
const EDGE: i32 = 4;

pub(crate) static PHONES: Slot<Phones> = Slot::new();

#[derive(Default)]
pub(crate) struct Phones {
    /// The page was on screen at the last tick.
    is_shown: bool,
    /// None until the list was read.
    devices: Option<Result<Vec<DeviceInfo>, String>>,
    reading: Option<Job<Result<Vec<DeviceInfo>, Error>>>,
    /// When the list is read again, for the phone that scans the code.
    again: f64,
    shown: Option<Shown>,
    making: Option<Job<Result<DeviceInvite, Error>>>,
    /// The port that was asked for in place of the usual one.
    port: Option<u16>,
    /// Those that are being signed out.
    removing: Vec<(String, Job<Result<(), Error>>)>,
}

/// What came of asking for a code.
pub(crate) enum Shown {
    Code {
        url: String,
        ends: i64,
        /// The devices there were before: another one has used the code.
        known: Vec<String>,
    },
    /// Nobody used it in time.
    TooOld,
    Missing {
        what: String,
        advice: String,
        is_port_taken: bool,
    },
}

pub fn page(app: &App, k: &Kit) -> Vec<Group> {
    let phones = &app[&PHONES];
    let rows = match &phones.devices {
        None => vec![],
        Some(Err(why)) => vec![Row::own("phones-unread", "The list can't be read", el()).about(why)],
        Some(Ok(devices)) if devices.is_empty() => vec![Row::own("no-phones", "None yet", el())],
        Some(Ok(devices)) => devices.iter().map(|device| device_row(phones, device, k)).collect(),
    };
    let mut groups = vec![(NAME, sign_in(app, k))];
    if !rows.is_empty() {
        groups.push(("Signed in", rows));
    }
    groups
}

/// The button that makes a code, and under it the code, or what is missing.
fn sign_in(app: &App, k: &Kit) -> Vec<Row> {
    let phones = &app[&PHONES];
    let is_code = matches!(phones.shown, Some(Shown::Code { .. }));
    let make = pill(if is_code { "New code" } else { "Show code" }, !is_code)
        .disabled(phones.making.is_some())
        .on_press(|app: &mut App| make(app, None));
    let new = Row::own("new-phone", "Sign a phone in", make.build(k).key("show-code"));
    let new = new.about(
        "It reaches this computer through your own Tailscale network, from anywhere.\n\
         Tailscale puts this computer's name on a public list of certificates.",
    );
    let under = match &phones.shown {
        None => None,
        Some(Shown::Code { url, .. }) => {
            let copy = copy_button(app, "copy-link", "Copy link", url.clone(), k);
            let control = row().center_y().gap(INLINE_GAP).child(copy).children(code(url));
            let words = "With the phone's camera or in the Vibest app. It works once, within five minutes.\n\
                         Or paste the link in the app.";
            Some(Row::own("phone-code", "Scan this code", control).about(words))
        }
        Some(Shown::TooOld) => {
            let row = Row::own("phone-code-old", "The code is too old", el());
            Some(row.about("Nobody scanned it in time. Show a new one."))
        }
        Some(Shown::Missing {
            what,
            advice,
            is_port_taken,
        }) => {
            let control = match is_port_taken {
                true => Some(other_port(phones.port, k)),
                false => help(advice).map(|help| helps(app, help, k)),
            };
            let row = Row::own("phone-missing", what, control.unwrap_or_else(el));
            let has_phones = matches!(&phones.devices, Some(Ok(devices)) if !devices.is_empty());
            Some(match (is_port_taken, has_phones) {
                (true, true) => row.about("The phones below have to sign in again then."),
                (true, false) => row,
                (false, _) => row.about(advice),
            })
        }
    };
    std::iter::once(new).chain(under).collect()
}

/// What leads to the thing that is missing.
fn helps(app: &App, help: Help, k: &Kit) -> El {
    match help {
        Help::Page(url) => pill("Open the page", false)
            .on_press(move |_: &mut App, tx: &mut Tx| drop(tx.open_url(url.as_str())))
            .build(k)
            .key("phone-help"),
        Help::Command(line) => command(app, "phone-help", "Run", line, k),
    }
}

/// Tailscale serves something else on the port that was tried.
fn other_port(tried: Option<u16>, k: &Kit) -> El {
    let port = if tried == Some(8443) { 10000 } else { 8443 };
    pill(format!("Use port {port}"), false)
        .on_press(move |app: &mut App| make(app, Some(port)))
        .build(k)
        .key("phone-port")
}

fn device_row(phones: &Phones, device: &DeviceInfo, k: &Kit) -> Row {
    let (id, name) = (device.device_id.to_string(), device.name.clone());
    let key = id.clone();
    let remove = pill("Remove", false)
        .disabled(phones.removing.iter().any(|(of, _)| *of == name))
        .on_press(move |app: &mut App| ask_remove(app, id.clone(), name.clone()))
        .build(k)
        .key(format!("remove-{key}"));
    Row::own(key, &device.name, remove).about(about(device, now()))
}

/// The code as squares, black on white in every theme, as the cameras read it.
fn code(url: &str) -> Option<El> {
    let code = QrCode::encode_text(url, QrCodeEcc::Medium).ok()?;
    let count = code.size() + 2 * EDGE;
    let square = (CODE / count as f32).floor().max(1.0);
    let mut shape = Shape::new();
    for y in 0..code.size() {
        for x in (0..code.size()).filter(|x| code.get_module(*x, y)) {
            let at = |place: i32| (place + EDGE) as f32 * square;
            shape = shape.rect([at(x), at(y), square, square], Color::BLACK);
        }
    }
    let side = count as f32 * square;
    let picture = el().size(side, side).radius(RADIUS).fill(Color::WHITE).shape(shape);
    Some(picture.key("qr-code").role("img").label("The code to scan"))
}

fn make(app: &mut App, port: Option<u16>) {
    let client = app[&STORE].client().clone();
    let job = app[&STORE].work().start(async move { client.device_add(port).await });
    let phones = &mut app[&PHONES];
    (phones.port, phones.making) = (port, Some(job));
}

fn ask_remove(app: &mut App, id: String, name: String) {
    let words = "It is signed out at once. A new code signs it in again.";
    confirm(app, format!("Remove {name}?"), words, "Remove", move |app, _| {
        let client = app[&STORE].client().clone();
        let job = app[&STORE].work().start(async move { client.device_remove(&id).await });
        app[&PHONES].removing.push((name, job));
    });
}

fn read(app: &mut App) {
    let client = app[&STORE].client().clone();
    let job = app[&STORE].work().start(async move { client.device_list().await });
    app[&PHONES].reading = Some(job);
}

pub(crate) fn poll(app: &mut App, at: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    let is_shown = is_shown(app, NAME);
    if app[&PHONES].is_shown != is_shown {
        // A code is not left on the screen of who went away from it.
        app[&PHONES] = Phones {
            is_shown,
            ..Phones::default()
        };
        if is_shown {
            read(app);
        }
        has_changed = true;
    }
    if app[&PHONES].making.as_ref().is_some_and(Job::is_ready) {
        let phones = &mut app[&PHONES];
        phones.shown = phones.making.take().and_then(|mut job| job.take()).map(|made| {
            let devices = phones.devices.as_ref().and_then(|devices| devices.as_ref().ok());
            shown(made, devices.map_or(&[], Vec::as_slice))
        });
        phones.again = at + AGAIN;
        has_changed = true;
    }
    if app[&PHONES].reading.as_ref().is_some_and(Job::is_ready) {
        let phones = &mut app[&PHONES];
        let read = phones.reading.take().and_then(|mut job| job.take());
        phones.devices = read.map(|read| read.map_err(|error| error.message()));
        if let Some(name) = phones.used_by() {
            phones.shown = None;
            messages::done(app, format!("{name} is signed in"), tx);
        }
        has_changed = true;
    }
    if let Some(Shown::Code { ends, .. }) = &app[&PHONES].shown {
        if *ends <= now() {
            app[&PHONES].shown = Some(Shown::TooOld);
            has_changed = true;
        } else if app[&PHONES].reading.is_none() && app[&PHONES].again <= at {
            app[&PHONES].again = at + AGAIN;
            read(app);
        }
        tx.wake_at_key(WAKE, app[&PHONES].again);
    }
    while let Some(at) = app[&PHONES].removing.iter().position(|(_, job)| job.is_ready()) {
        let (name, mut job) = app[&PHONES].removing.swap_remove(at);
        if let Some(Err(error)) = job.take() {
            messages::failed(app, format!("Couldn't remove {name}"), error.message(), tx);
        }
        read(app);
        has_changed = true;
    }
    has_changed
}

/// What vibestd answered to the wish for a code.
fn shown(made: Result<DeviceInvite, Error>, devices: &[DeviceInfo]) -> Shown {
    match made {
        Ok(invite) => Shown::Code {
            url: invite.url,
            ends: millis(&invite.expires_at) as i64,
            known: devices.iter().map(|device| device.device_id.to_string()).collect(),
        },
        Err(error) => {
            let what = error.message();
            let (advice, is_port_taken) = match error {
                Error::Api { action, tag, .. } => {
                    let advice = action.map(|action| format!("{action} Then show the code."));
                    (advice.unwrap_or_default(), tag == "TailscalePortTaken")
                }
                _ => (String::new(), false),
            };
            Shown::Missing {
                what,
                advice,
                is_port_taken,
            }
        }
    }
}

impl Phones {
    /// The name of the device that signed in with the code that is shown.
    fn used_by(&self) -> Option<String> {
        let Some(Shown::Code { known, .. }) = &self.shown else {
            return None;
        };
        let devices = self.devices.as_ref()?.as_ref().ok()?;
        let new = devices.iter().find(|device| !known.contains(&device.device_id));
        new.map(|device| device.name.clone())
    }
}

/// Shows a made-up code, for `--scene`.
pub fn story(app: &mut App) {
    app[&PHONES].is_shown = true;
    app[&PHONES].again = f64::MAX;
    app[&PHONES].devices = Some(Ok(vec![]));
    app[&PHONES].shown = Some(Shown::Code {
        url: "https://mac.tail1234.ts.net/auth/enter?code=8f3b2c9d4e5f60718293a4b5".into(),
        ends: now() + 5 * 60_000 - 1,
        known: vec![],
    });
}
