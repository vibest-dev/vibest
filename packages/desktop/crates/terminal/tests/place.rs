#![allow(clippy::unwrap_used, reason = "a test that cannot go on fails")]

use std::collections::HashMap;

use vibest_terminal::place::{Place, Unreachable, place};

fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

fn socket(env: &[(&str, &str)]) -> String {
    let env = map(env);
    let place = place("hc", false, &map(&[("address", "t1")]), |name| env.get(name).cloned()).unwrap();
    place.socket.to_str().unwrap().to_owned()
}

#[test]
fn the_default_socket_follows_the_environment_as_herdr_core_does() {
    let home = ("HOME", "/home/me");
    assert_eq!(socket(&[home]), "/home/me/.local/state/herdr-core/default/default.sock");
    assert_eq!(
        socket(&[home, ("XDG_STATE_HOME", "/state")]),
        "/state/herdr-core/default/default.sock"
    );
    assert_eq!(
        socket(&[home, ("HC_SESSION", "vt")]),
        "/home/me/.local/state/herdr-core/vt/vt.sock"
    );
    let runtime = ("XDG_RUNTIME_DIR", "/run/me");
    assert_eq!(socket(&[home, runtime]), "/run/me/herdr-core/default.sock");
    assert_eq!(
        socket(&[home, runtime, ("HC_SESSION", "vt")]),
        "/run/me/herdr-core/vt.sock"
    );
    assert_eq!(socket(&[home, runtime, ("HC_SOCKET", "/tmp/hc.sock")]), "/tmp/hc.sock");
    assert_eq!(
        socket(&[
            home,
            ("HC_SOCKET", ""),
            ("HC_SESSION", ""),
            ("XDG_RUNTIME_DIR", ""),
            ("XDG_STATE_HOME", "")
        ]),
        "/home/me/.local/state/herdr-core/default/default.sock"
    );
}

#[test]
fn a_target_with_a_socket_is_on_that_core_and_a_machines_address_stays_as_it_is() {
    let target = map(&[("address", "beta/t7"), ("socket", "/tmp/other.sock")]);
    assert_eq!(
        place("hc", false, &target, |_| None),
        Ok(Place {
            socket: "/tmp/other.sock".into(),
            address: "beta/t7".into()
        })
    );
}

#[test]
fn only_a_local_herdr_core_terminal_is_reachable() {
    let target = map(&[("address", "t1")]);
    assert_eq!(
        place("herdr", false, &target, |_| None),
        Err(Unreachable::Runtime("herdr".into()))
    );
    assert_eq!(place("hc", true, &target, |_| None), Err(Unreachable::OtherEnvironment));
    assert_eq!(place("hc", false, &map(&[]), |_| None), Err(Unreachable::NoAddress));
}
