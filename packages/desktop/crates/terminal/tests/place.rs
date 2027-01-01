#![allow(clippy::unwrap_used, reason = "a test that cannot go on fails")]

use std::collections::HashMap;
use std::path::Path;

use vibest_terminal::place::{Host, Place, Unreachable, place};

fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

fn no_run_dir() -> Host<fn(&Path) -> bool> {
    Host {
        uid: Some(1000),
        is_dir: |_| false,
    }
}

fn socket_with(env: &[(&str, &str)], uid: Option<u32>, dirs: &[&str]) -> String {
    let env = map(env);
    let host = Host {
        uid,
        is_dir: |path: &Path| dirs.iter().any(|dir| Path::new(dir) == path),
    };
    let place = place(
        "hc",
        false,
        &map(&[("address", "t1")]),
        |name| env.get(name).cloned(),
        host,
    )
    .unwrap();
    place.socket.to_str().unwrap().to_owned()
}

fn socket(env: &[(&str, &str)]) -> String {
    socket_with(env, Some(1000), &[])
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
        socket_with(&[home, runtime], Some(1000), &["/run/user/1000"]),
        "/run/me/herdr-core/default.sock"
    );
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
fn without_xdg_runtime_dir_uses_run_user_uid_when_it_is_a_directory() {
    let home = ("HOME", "/home/me");
    assert_eq!(
        socket_with(&[home], Some(1000), &["/run/user/1000"]),
        "/run/user/1000/herdr-core/default.sock"
    );
    assert_eq!(
        socket_with(
            &[home, ("XDG_RUNTIME_DIR", ""), ("HC_SESSION", "vt")],
            Some(1000),
            &["/run/user/1000"]
        ),
        "/run/user/1000/herdr-core/vt.sock"
    );
    assert_eq!(
        socket_with(&[home, ("XDG_STATE_HOME", "/state")], Some(1000), &["/run/user/1000"]),
        "/run/user/1000/herdr-core/default.sock"
    );
    assert_eq!(
        socket_with(&[home], Some(1000), &["/run/user/2000"]),
        "/home/me/.local/state/herdr-core/default/default.sock"
    );
    assert_eq!(
        socket_with(&[home], None, &["/run/user/1000"]),
        "/home/me/.local/state/herdr-core/default/default.sock"
    );
}

#[test]
fn a_target_with_a_socket_is_on_that_core_and_a_machines_address_stays_as_it_is() {
    let target = map(&[("address", "beta/t7"), ("socket", "/tmp/other.sock")]);
    assert_eq!(
        place("hc", false, &target, |_| None, no_run_dir()),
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
        place("herdr", false, &target, |_| None, no_run_dir()),
        Err(Unreachable::Runtime("herdr".into()))
    );
    assert_eq!(
        place("hc", true, &target, |_| None, no_run_dir()),
        Err(Unreachable::OtherEnvironment)
    );
    assert_eq!(
        place("hc", false, &map(&[]), |_| None, no_run_dir()),
        Err(Unreachable::NoAddress)
    );
}
