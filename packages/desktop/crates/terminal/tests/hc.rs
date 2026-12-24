//! The client against a core on the other end of a socket pair: no hc, no real socket path.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "the test is the other end of the socket"
)]

mod fake_core;

use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use fake_core::FakeCore;
use serde_json::{Value, json};
use vibest_terminal::hc::{self, Core, GENERATION, Mismatch, Sink, Stream, USES, Unclaimed};

fn open(
    features: &[&str],
    answer: impl FnMut(&Value) -> Result<Value, Value> + Send + 'static,
) -> (Arc<Core>, FakeCore) {
    let (client, socket) = UnixStream::pair().unwrap();
    let fake = FakeCore::serve(socket, features, answer);
    (Core::open(client).unwrap(), fake)
}

fn stream() -> (Sink, mpsc::Receiver<Stream>) {
    let (sender, stream) = mpsc::channel();
    let sink = move |item| {
        sender.send(item).ok();
    };
    (Box::new(sink), stream)
}

fn follow(core: &Core, channel: u32) -> mpsc::Receiver<Stream> {
    let (sink, stream) = stream();
    core.follow(channel, sink);
    stream
}

fn next(stream: &mpsc::Receiver<Stream>) -> Stream {
    stream
        .recv_timeout(Duration::from_secs(10))
        .expect("the stream is open")
}

fn data(stream: &mpsc::Receiver<Stream>) -> Vec<u8> {
    match next(stream) {
        Stream::Data(bytes) => bytes,
        _ => panic!("not DATA"),
    }
}

#[test]
fn a_frame_is_channel_kind_length_and_payload_in_little_endian() {
    let bytes = hc::encode(0x0102, hc::RESIZE, b"abc");
    assert_eq!(bytes, [2, 1, 0, 0, hc::RESIZE, 3, 0, 0, 0, b'a', b'b', b'c']);
    let mut reader = bytes.as_slice();
    assert_eq!(hc::read_frame(&mut reader), Some((0x0102, hc::RESIZE, b"abc".to_vec())));
    assert_eq!(hc::read_frame(&mut reader), None);
}

#[test]
fn a_core_serves_the_window_by_generation_version_and_methods() {
    let hello = |generation: u64, version: &str, methods: &[&str]| {
        hc::check(&json!({"generation": generation, "version": version, "methods": methods}))
    };
    assert_eq!(hello(GENERATION, "9.9.9", USES), Ok(()));
    assert_eq!(hello(GENERATION, &hc::core_min(), USES), Ok(()));
    let too_old = Mismatch::TooOld {
        have: "0.0.1".into(),
        need: hc::core_min(),
    };
    assert_eq!(hello(GENERATION, "0.0.1", USES), Err(too_old));
    assert_eq!(hello(2, "9.9.9", USES), Err(Mismatch::Newer { generation: 2 }));
    assert_eq!(
        hello(GENERATION, "9.9.9", &[]),
        Err(Mismatch::Missing(vec!["terminal.attach".into()]))
    );
}

#[test]
fn a_subscription_has_the_terminals_there_are_and_then_their_events() {
    let (core, fake) = open(&[], |request| {
        assert_eq!(request["method"], "events.subscribe");
        assert_eq!(request["params"], json!({"labels": {"vibest.runtime": "hc"}}));
        Ok(json!({"channel": 3, "seq": 1, "terminals": [{"address": "t1"}]}))
    });
    let (sink, stream) = stream();
    let events = core.subscribe(json!({"vibest.runtime": "hc"}), sink).unwrap();
    assert_eq!(events.snapshot["terminals"][0]["address"], "t1");
    assert_eq!(
        fake.received(),
        (3, hc::CREDIT, (1024u32 * 1024).to_le_bytes().to_vec())
    );
    fake.send(3, hc::DATA, b"{}\n");
    assert_eq!(data(&stream), b"{}\n");
}

#[test]
fn an_attached_terminal_streams_until_its_program_exits() {
    let (core, fake) = open(&["size_control"], |request| {
        assert_eq!(request["method"], "terminal.attach");
        assert_eq!(request["params"]["terminal"], "beta/t7");
        assert_eq!(request["params"]["resumed"], true);
        assert_eq!(request["params"]["display"]["bg"], "#ffffff");
        Ok(json!({"channel": 5, "size_control": true, "terminal": {"title": "zsh"}}))
    });
    assert_eq!(hc::check(&core.hello), Ok(()));
    let attached = core.attach("beta/t7", 80, 24, json!({"bg": "#ffffff"}), true).unwrap();
    assert!(attached.size_control);
    assert_eq!(attached.terminal["title"], "zsh");
    let stream = follow(&core, attached.channel);

    fake.send(5, hc::DATA, b"$ ");
    assert_eq!(data(&stream), b"$ ");
    core.credit(5, 2);
    assert_eq!(fake.received(), (5, hc::CREDIT, vec![2, 0, 0, 0]));
    core.resize(5, 100, 30);
    assert_eq!(fake.received(), (5, hc::RESIZE, vec![100, 0, 30, 0]));
    fake.send(5, 7, &[100, 0, 30, 0, 1]);
    assert!(matches!(
        next(&stream),
        Stream::SizeControl {
            cols: 100,
            rows: 30,
            leads: true
        }
    ));

    fake.send(5, hc::CLOSE, br#"{"reason":"exited"}"#);
    assert!(matches!(next(&stream), Stream::Closed(why) if why["reason"] == "exited"));
    assert!(stream.recv_timeout(Duration::from_secs(10)).is_err());
}

#[test]
fn an_attach_nobody_claims_is_let_go() {
    let (core, fake) = open(&[], |_| Ok(json!({"channel": 5})));
    let attach = || Unclaimed::new(core.clone(), core.attach("t1", 80, 24, json!({}), true).unwrap());
    let (_, claimed) = attach().claim();
    core.input(claimed.channel, b"x");
    assert_eq!(fake.received(), (5, hc::DATA, b"x".to_vec()));
    drop(attach());
    assert_eq!(fake.received(), (5, hc::CLOSE, vec![]));
}

#[test]
fn a_dropped_connection_ends_streams_and_calls() {
    let (core, fake) = open(&[], |_| Ok(json!({"channel": 5})));
    let attached = core.attach("t1", 80, 24, json!({}), true).unwrap();
    let stream = follow(&core, attached.channel);
    drop(fake);
    assert!(matches!(next(&stream), Stream::Lost));
    let error = core.call("terminal.attach", json!({})).unwrap_err();
    assert!(format!("{error:#}").contains("lost the core"));
}

#[test]
fn replies_are_told_from_typing_only_when_the_core_and_the_terminals_path_can() {
    let cases: [(&[&str], bool, u8); 3] = [
        (&["automatic_input"], true, hc::AUTOMATIC_INPUT),
        (&["automatic_input"], false, hc::DATA),
        (&[], true, hc::DATA),
    ];
    for (features, path, kind) in cases {
        let (core, fake) = open(features, move |_| Ok(json!({"channel": 7, "automatic_input": path})));
        core.attach("t1", 80, 24, json!({}), true).unwrap();
        core.automatic_input(7, b"\x1b[48;24;80t");
        assert_eq!(fake.received(), (7, kind, b"\x1b[48;24;80t".to_vec()));
        core.input(7, b"x");
        assert_eq!(fake.received(), (7, hc::DATA, b"x".to_vec()));
    }
}

#[test]
fn an_older_relay_path_gets_an_active_attach_before_its_paint_is_drawn() {
    let requests = Arc::new(Mutex::new(Vec::<Value>::new()));
    let seen = requests.clone();
    let (core, fake) = open(&["size_control"], move |request| {
        let mut seen = seen.lock().unwrap();
        seen.push(request["params"].clone());
        Ok(json!({"channel": 6 + seen.len(), "size_control": false}))
    });
    let attached = core.attach("older/t1", 120, 40, json!({}), true).unwrap();
    assert!(!attached.size_control);
    assert_eq!(attached.channel, 8);
    let stream = follow(&core, attached.channel);
    assert_eq!(fake.received(), (7, hc::CLOSE, vec![]));
    fake.send(7, hc::DATA, b"wrong grid");
    fake.send(8, hc::DATA, b"fitted grid");
    assert_eq!(data(&stream), b"fitted grid");

    let requests = requests.lock().unwrap();
    assert_eq!(
        (&requests[0]["resumed"], &requests[0]["size_control"]),
        (&json!(true), &json!(true))
    );
    assert_eq!(
        (&requests[1]["resumed"], &requests[1]["size_control"]),
        (&json!(false), &json!(false))
    );
    assert_eq!((&requests[1]["cols"], &requests[1]["rows"]), (&json!(120), &json!(40)));
}

#[test]
fn a_file_is_copied_beside_the_terminal_and_a_refusal_keeps_the_cores_reason() {
    let file = Path::new(env!("CARGO_TARGET_TMPDIR")).join("a note.txt");
    std::fs::write(&file, "hello").unwrap();
    let (core, _fake) = open(&[], |request| {
        assert_eq!(request["method"], "terminal.put");
        if request["params"]["terminal"] == "gone/t1" {
            return Err(json!({"message": "gone is offline", "data": {"kind": "unavailable"}}));
        }
        assert_eq!(
            request["params"],
            json!({"terminal": "beta/t7", "name": "a note.txt", "data": "aGVsbG8="})
        );
        Ok(json!({"path": "/tmp/put/a note.txt", "bytes": 5}))
    });
    assert_eq!(core.put("beta/t7", &file).unwrap(), "/tmp/put/a note.txt");
    let refused = core.put("gone/t1", &file).unwrap_err();
    assert_eq!(hc::error_kind(&refused), Some("unavailable"));
    assert!(format!("{refused:#}").contains("gone is offline"));
}

#[test]
fn a_socket_without_a_core_is_an_error_that_names_it() {
    let nowhere = Path::new(env!("CARGO_TARGET_TMPDIR")).join("no-core.sock");
    let error = Core::connect(&nowhere).err().expect("nothing listens there");
    assert!(error.to_string().contains("no-core.sock"));
}
