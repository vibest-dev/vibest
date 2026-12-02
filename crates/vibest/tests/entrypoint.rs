use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;

const BIN: &str = env!("CARGO_BIN_EXE_vibest");

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-it-{}-{label}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dirs");
    }
    let tmp = path.with_extension("tmp");
    {
        let mut file = File::create(&tmp).expect("create temp script");
        file.write_all(content.as_bytes()).expect("write script");
        file.sync_all().expect("sync script");
    }
    let mut perms = fs::metadata(&tmp).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&tmp, perms).expect("chmod script");
    fs::rename(&tmp, path).expect("rename script");
}

fn install_binary(src: &Path, dest: &Path) {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).expect("create binary parent dirs");
    }
    if fs::hard_link(src, dest).is_ok() {
        return;
    }
    let tmp = dest.with_extension("tmp");
    fs::copy(src, &tmp).expect("copy vibest binary");
    if let Ok(file) = File::open(&tmp) {
        let _ = file.sync_all();
    }
    let mut perms = fs::metadata(&tmp)
        .expect("stat copied binary")
        .permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&tmp, perms).expect("chmod copied binary");
    fs::rename(&tmp, dest).expect("rename copied binary");
}

fn run_output(command: &mut Command) -> Output {
    for attempt in 0..10 {
        match command.output() {
            Ok(out) => return out,
            Err(error) if error.kind() == io::ErrorKind::ExecutableFileBusy && attempt < 9 => {
                thread::sleep(Duration::from_millis(20));
            }
            Err(error) => panic!("failed to run command: {error}"),
        }
    }
    unreachable!()
}

fn stub_cli_script() -> &'static str {
    "#!/bin/sh\nprintf 'CLI:%s\\n' \"$VIBEST_CLI\"\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

fn canonical_bin() -> PathBuf {
    fs::canonicalize(BIN).expect("canonicalize binary")
}

#[test]
fn version_flags_print_exact_version_without_execing_cli() {
    let dir = TempDir::new("version");
    let missing_cli = dir.0.join("does-not-exist");
    let expected = format!("vibest v{}\n", vibest::VERSION);

    for flag in ["--version", "-v"] {
        let out = Command::new(BIN)
            .arg(flag)
            .env("VIBEST_CLI_EXEC", &missing_cli)
            .output()
            .expect("run vibest");

        assert!(out.status.success(), "{flag} failed: {:?}", out);
        assert_eq!(String::from_utf8_lossy(&out.stdout), expected);
        assert!(out.stderr.is_empty());
    }
}

#[test]
fn help_flags_render_natively_without_execing_cli() {
    let dir = TempDir::new("help-native");
    let missing_cli = dir.0.join("does-not-exist");

    for argv in [
        &["--help"][..],
        &["-h"],
        &["ls", "--help"],
        &["task", "update", "-h"],
        &["upgrade", "--help"],
        &["mcp", "rm", "--help"],
        &["connect", "--help"],
    ] {
        let out = Command::new(BIN)
            .args(argv)
            .env("VIBEST_CLI_EXEC", &missing_cli)
            .output()
            .expect("run vibest help");

        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.contains("USAGE\n  vibest"), "{argv:?}: {stdout}");
        assert!(out.stderr.is_empty());
    }
}

#[test]
fn completions_flags_render_natively_without_execing_cli() {
    let dir = TempDir::new("completions-native");
    let missing_cli = dir.0.join("does-not-exist");

    for (argv, expected_prefix) in [
        (
            &["--completions", "bash"][..],
            "###-begin-vibest-completions-###\n",
        ),
        (&["--completions", "zsh"], "#compdef vibest\n"),
        (
            &["--completions", "fish"],
            "###-begin-vibest-completions-###\n",
        ),
        (
            &["--completions", "powershell"],
            "###-begin-vibest-completions-###\n",
        ),
        (
            &["--completions", "sh"],
            "###-begin-vibest-completions-###\n",
        ),
        (
            &["--completions", "pwsh"],
            "###-begin-vibest-completions-###\n",
        ),
        (
            &["--completions=fish"],
            "###-begin-vibest-completions-###\n",
        ),
    ] {
        let out = Command::new(BIN)
            .args(argv)
            .env("VIBEST_CLI_EXEC", &missing_cli)
            .output()
            .expect("run vibest completions");

        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.starts_with(expected_prefix), "{argv:?}: {stdout}");
        assert!(out.stderr.is_empty());
    }
}

#[test]
fn usage_errors_render_natively_with_exit_2_without_execing_cli() {
    let dir = TempDir::new("usage-native");
    let missing_cli = dir.0.join("does-not-exist");

    for (argv, expected_usage, expected_stderr) in [
        (
            &["skill", "list"][..],
            "  vibest skill <subcommand> [flags]",
            "\nERROR\n  Unknown subcommand \"list\" for \"vibest skill\"\n\n  Did you mean this?\n    ls\n",
        ),
        (
            &["ls", "--al"],
            "  vibest ls [flags]",
            "\nERROR\n  Unrecognized flag: --al in command vibest ls\n\n  Did you mean this?\n    --all\n    -a\n",
        ),
        (
            &["--help", "--help"],
            "  vibest <subcommand> [flags]",
            "\nERROR\n  Invalid value for flag --help: \"2 occurrences\". Expected: at most 1 value\n",
        ),
        (
            &["peek", "-n", "abc"],
            "  vibest peek [flags] <id>",
            "\nERROR\n  Missing required argument: id\n",
        ),
        (
            &["--completions"],
            "  vibest <subcommand> [flags]",
            "\nERROR\n  Missing value for flag --completions. Expected: bash | zsh | fish | powershell | sh | pwsh\n",
        ),
    ] {
        let out = Command::new(BIN)
            .args(argv)
            .env("VIBEST_CLI_EXEC", &missing_cli)
            .env_remove("NO_COLOR")
            .env_remove("FORCE_COLOR")
            .output()
            .expect("run vibest usage error");

        assert_eq!(out.status.code(), Some(2), "{argv:?}: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(stdout.contains(expected_usage), "{argv:?} stdout: {stdout}");
        assert_eq!(stderr, expected_stderr, "{argv:?} stderr mismatch");
    }
}

#[test]
fn closed_stdout_pipe_exits_cleanly_without_panic() {
    let dir = TempDir::new("broken-pipe");
    let missing_cli = dir.0.join("does-not-exist");

    for argv in [&["--help"][..], &["--completions", "fish"]] {
        let mut child = Command::new(BIN)
            .args(argv)
            .env("VIBEST_CLI_EXEC", &missing_cli)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn vibest");

        let mut stdout = child.stdout.take().expect("stdout");
        let mut head = [0u8; 16];
        stdout.read_exact(&mut head).expect("read first 16 bytes");
        drop(stdout);

        let mut stderr = Vec::new();
        child
            .stderr
            .take()
            .expect("stderr")
            .read_to_end(&mut stderr)
            .expect("read stderr");
        let status = child.wait().expect("wait vibest");

        assert_eq!(
            status.code(),
            Some(0),
            "{argv:?} exited non-zero: {status:?}, stderr={}",
            String::from_utf8_lossy(&stderr)
        );
        assert!(
            stderr.is_empty(),
            "{argv:?} wrote stderr on closed pipe: {}",
            String::from_utf8_lossy(&stderr)
        );
    }
}

#[test]
fn daemon_commands_exec_vibestd_with_exact_argv_and_vibest_cli() {
    let dir = TempDir::new("daemon-exec");
    let stub = dir.0.join("stub-daemon");
    write_executable(&stub, stub_cli_script());
    let expected_cli = canonical_bin();

    let cases: &[&[&str]] = &[
        &["daemon", "--foreground"],
        &["daemon", "--foreground", "--import"],
        &["daemon", "import-check"],
    ];

    for argv in cases {
        let out = run_output(
            Command::new(BIN)
                .args(*argv)
                .env_remove("VIBEST_CLI")
                .env("VIBEST_DAEMON_EXEC", &stub),
        );

        assert!(out.status.success(), "{argv:?} failed: {:?}", out);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("CLI:{}", expected_cli.display()));
        assert_eq!(lines[1], format!("ARGC:{}", argv.len()));
        for (idx, expected_arg) in argv.iter().enumerate() {
            assert_eq!(lines[2 + idx], format!("ARG:{expected_arg}"));
        }
    }

    let preserved = run_output(
        Command::new(BIN)
            .args(["daemon", "import-check"])
            .env("VIBEST_CLI", "/custom/bin/vibest")
            .env("VIBEST_CLI_EXEC", &stub),
    );
    assert!(preserved.status.success());
    let stdout = String::from_utf8_lossy(&preserved.stdout);
    assert_eq!(stdout.lines().next(), Some("CLI:/custom/bin/vibest"));
}

#[test]
fn harness_hook_fast_path_hits_unix_socket_without_execing_cli() {
    let dir = TempDir::new("hook");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(
        &stub,
        &format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display()),
    );

    let listener = UnixListener::bind(&sock).expect("bind socket");
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let mut reader = BufReader::new(&mut stream);
        let mut request_line = String::new();
        reader.read_line(&mut request_line).expect("request line");

        let mut content_length = 0usize;
        let mut harness_header = None;
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).expect("header line");
            let trimmed = line.trim_end_matches(['\r', '\n']);
            if trimmed.is_empty() {
                break;
            }
            if let Some((k, v)) = trimmed.split_once(':') {
                if k.eq_ignore_ascii_case("content-length") {
                    content_length = v.trim().parse().unwrap_or(0);
                } else if k.eq_ignore_ascii_case("vibest-harness") {
                    harness_header = Some(v.trim().to_string());
                }
            }
        }
        let mut body = vec![0u8; content_length];
        if content_length > 0 {
            reader.read_exact(&mut body).expect("read body");
        }
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n{\"ok\":123}")
            .expect("write response");
        (request_line, harness_header, body)
    });

    let mut child = Command::new(BIN)
        .args([
            "harness",
            "hook",
            "/api/hook/test",
            "vibest-harness: claude",
        ])
        .env("VIBEST_HOME", &dir.0)
        .env("VIBEST_SESSION_ID", "ses_hook")
        .env("VIBEST_PROJECT_ID", "prj_hook")
        .env("VIBEST_CLI_EXEC", &stub)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn vibest harness hook");

    child
        .stdin
        .take()
        .expect("stdin")
        .write_all(b"{\"event\":\"ping\"}")
        .expect("write stdin");

    let out = child.wait_with_output().expect("wait hook");
    let (request_line, harness_header, body) = server.join().expect("join server");

    assert!(out.status.success(), "hook failed: {:?}", out);
    assert!(!sentinel.exists(), "vibestd should not have been invoked");
    assert_eq!(String::from_utf8_lossy(&out.stdout), "{\"ok\":123}");
    assert_eq!(request_line.trim(), "POST /api/hook/test HTTP/1.1");
    assert_eq!(harness_header.as_deref(), Some("claude"));
    assert_eq!(body, b"{\"event\":\"ping\"}");
}

#[test]
fn connect_fast_path_speaks_vbhttp01_directly_without_execing_cli() {
    let dir = TempDir::new("connect-fast");
    let sock = dir.0.join("vibest.sock");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(
        &stub,
        &format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display()),
    );

    let listener = UnixListener::bind(&sock).expect("bind socket");
    let server = thread::spawn(move || {
        let _ = listener.accept();
    });

    let mut child = Command::new(BIN)
        .arg("connect")
        .env("VIBEST_HOME", &dir.0)
        .env_remove("VIBEST_SESSION_ID")
        .env("VIBEST_CLI_EXEC", &stub)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn vibest connect");

    let mut stdin = child.stdin.take().expect("stdin");
    let mut stdout = child.stdout.take().expect("stdout");

    let mut frame = Vec::new();
    frame.extend_from_slice(b"VBHTTP01");
    frame.push(8);
    frame.extend_from_slice(&0u32.to_be_bytes());
    frame.extend_from_slice(&0u32.to_be_bytes());
    stdin.write_all(&frame).expect("write handshake and ping");
    stdin.flush().expect("flush stdin");

    let mut expected = Vec::new();
    expected.extend_from_slice(b"VBHTTP01");
    expected.push(9);
    expected.extend_from_slice(&0u32.to_be_bytes());
    expected.extend_from_slice(&0u32.to_be_bytes());

    let mut received = vec![0u8; expected.len()];
    stdout
        .read_exact(&mut received)
        .expect("read handshake and pong");
    drop(stdin);

    let status = child.wait().expect("wait connect");
    server.join().expect("join server");

    assert!(status.success(), "connect failed: {:?}", status);
    assert!(!sentinel.exists(), "vibestd should not have been invoked");
    assert_eq!(received, expected);
}

#[test]
fn connect_autostarts_daemon_on_unavailable_and_reports_failure_with_clean_stdout() {
    let dir = TempDir::new("connect-autostart");
    let record = dir.0.join("daemon-started");
    let stub = dir.0.join("stub-daemon");
    write_executable(
        &stub,
        &format!(
            "#!/bin/sh\nprintf '%s\\n' \"$*\" > '{}'\necho 'BootFailed: mock daemon declined to bind'\nexit 1\n",
            record.display()
        ),
    );

    let out = run_output(
        Command::new(BIN)
            .arg("connect")
            .env("VIBEST_HOME", &dir.0)
            .env_remove("VIBEST_SESSION_ID")
            .env_remove("VIBEST_CLI")
            .env("VIBEST_DAEMON_EXEC", &stub),
    );

    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
    let recorded = fs::read_to_string(&record).expect("daemon should have been spawned");
    assert_eq!(recorded.trim(), "daemon --foreground");
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        stderr.contains("BootFailed: mock daemon declined to bind"),
        "stderr={stderr}"
    );
}

#[test]
fn connect_refuses_agent_session_without_execing_cli() {
    let dir = TempDir::new("connect-agent");
    let sentinel = dir.0.join("cli-was-invoked");
    let stub = dir.0.join("stub-cli");
    write_executable(
        &stub,
        &format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display()),
    );

    let out = Command::new(BIN)
        .arg("connect")
        .env("VIBEST_HOME", &dir.0)
        .env("VIBEST_SESSION_ID", "ses_blocked")
        .env("VIBEST_CLI_EXEC", &stub)
        .output()
        .expect("run vibest connect as agent");

    assert_eq!(out.status.code(), Some(1));
    assert!(!sentinel.exists());
    assert!(out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).contains("Forbidden"));
}

#[test]
fn symlinked_bin_resolves_packaged_libexec_vibestd() {
    let dir = TempDir::new("symlink");
    let pkg_bin = dir.0.join("pkg").join("bin").join("vibest");
    let pkg_libexec = dir.0.join("pkg").join("libexec").join("vibestd");
    let usr_link = dir.0.join("usr-bin").join("vibest");

    fs::create_dir_all(usr_link.parent().expect("usr-bin parent")).expect("mkdir usr-bin");
    install_binary(Path::new(BIN), &pkg_bin);
    write_executable(&pkg_libexec, stub_cli_script());
    symlink(&pkg_bin, &usr_link).expect("symlink vibest");

    let out = run_output(
        Command::new(&usr_link)
            .args(["daemon", "import-check"])
            .env_remove("VIBEST_CLI")
            .env_remove("VIBEST_CLI_EXEC")
            .env_remove("VIBEST_DAEMON_EXEC"),
    );

    assert!(out.status.success(), "symlink run failed: {:?}", out);
    let expected_cli = fs::canonicalize(&pkg_bin).expect("canonical pkg_bin");
    let stdout = String::from_utf8_lossy(&out.stdout);
    let lines: Vec<&str> = stdout.lines().collect();
    assert_eq!(lines[0], format!("CLI:{}", expected_cli.display()));
    assert_eq!(lines[1], "ARGC:2");
    assert_eq!(lines[2], "ARG:daemon");
    assert_eq!(lines[3], "ARG:import-check");
}

#[test]
fn exec_daemon_preserves_canonical_bin_path_as_argv0_in_packaged_layout() {
    let dir = TempDir::new("argv0");
    let pkg_bin = dir.0.join("pkg").join("bin").join("vibest");
    let pkg_libexec = dir.0.join("pkg").join("libexec").join("vibestd");
    let usr_link = dir.0.join("usr-bin").join("vibest");
    let script = dir.0.join("daemon");

    fs::create_dir_all(pkg_libexec.parent().expect("pkg libexec parent"))
        .expect("mkdir pkg/libexec");
    fs::create_dir_all(usr_link.parent().expect("usr-bin parent")).expect("mkdir usr-bin");
    install_binary(Path::new(BIN), &pkg_bin);
    symlink("/bin/sh", &pkg_libexec).expect("symlink /bin/sh as libexec/vibestd");
    symlink(&pkg_bin, &usr_link).expect("symlink vibest");
    fs::write(&script, "printf 'PS:%s\\n' \"$(ps -p $$ -o command=)\"\n").expect("write script");

    let out = run_output(
        Command::new(&usr_link)
            .args(["daemon", "--foreground"])
            .current_dir(&dir.0)
            .env_remove("VIBEST_CLI")
            .env_remove("VIBEST_CLI_EXEC")
            .env_remove("VIBEST_DAEMON_EXEC"),
    );

    assert!(out.status.success(), "argv0 run failed: {:?}", out);
    let expected_bin = fs::canonicalize(&pkg_bin).expect("canonical pkg_bin");
    let stdout = String::from_utf8_lossy(&out.stdout);
    let ps_line = stdout.lines().next().unwrap_or("");
    assert!(
        ps_line.starts_with(&format!("PS:{}", expected_bin.display())),
        "expected ps command to start with canonical bin/vibest path, got: {stdout}"
    );
    assert!(
        !ps_line.contains("libexec/vibestd"),
        "ps command leaked internal libexec/vibestd path: {stdout}"
    );
}

#[test]
fn missing_vibestd_exits_127_with_clear_error() {
    let dir = TempDir::new("missing");
    let missing = dir.0.join("missing-vibestd");

    let out = run_output(
        Command::new(BIN)
            .args(["daemon", "import-check"])
            .env("VIBEST_DAEMON_EXEC", &missing),
    );

    assert_eq!(out.status.code(), Some(127));
    assert!(out.stdout.is_empty());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("could not find vibestd"));
}

#[test]
fn wave_5_1b_commands_handle_local_checks_natively_without_execing_cli() {
    let dir = TempDir::new("wave-5-1b-native");
    let missing = dir.0.join("does-not-exist");

    for (argv, extra_env, expected_prefix) in [
        (
            &["project", "create", "/tmp/c", "--from", "/a"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project create;",
        ),
        (
            &["project", "add"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project add;",
        ),
        (
            &["project", "move", "/old"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project move;",
        ),
        (
            &["project", "archive"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project archive;",
        ),
        (
            &["project", "unarchive", "prj_12345678"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project unarchive;",
        ),
        (
            &["machine", "add", "mini", "user@host"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest machine add;",
        ),
        (
            &["mcp", "add", "srv"][..],
            None,
            "McpConfigError: Provide either --url or a local command",
        ),
        (
            &["mcp", "call", "srv"][..],
            None,
            "McpConfigError: Specify <server> <tool> [json] or <server.tool> [json]",
        ),
        (
            &["mcp", "exec"][..],
            None,
            "McpConfigError: Provide JavaScript code or --file <script.js>",
        ),
        (
            &["automation", "create", "job"][..],
            None,
            "AutomationInvalidError: Specify exactly one trigger:",
        ),
    ] {
        let mut cmd = Command::new(BIN);
        cmd.args(argv)
            .env("VIBEST_CLI_EXEC", &missing)
            .env_remove("VIBEST_SESSION_ID");
        if let Some((k, v)) = extra_env {
            cmd.env(k, v);
        }
        let out = cmd.output().expect("run native wave 5.1b command");
        assert_eq!(out.status.code(), Some(1), "argv={argv:?}, out={out:?}");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.starts_with(expected_prefix),
            "argv={argv:?}, expected prefix {expected_prefix:?}, got {stderr:?}"
        );
    }
}

#[test]
fn wave_5_1b_commands_handle_local_checks_natively_without_execing_cli() {
    let dir = TempDir::new("wave-5-1b-native");
    let missing = dir.0.join("does-not-exist");

    for (argv, extra_env, expected_prefix) in [
        (
            &["project", "create", "/tmp/c", "--from", "/a"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project create;",
        ),
        (
            &["project", "add"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project add;",
        ),
        (
            &["project", "move", "/old"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project move;",
        ),
        (
            &["project", "archive"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project archive;",
        ),
        (
            &["project", "unarchive", "prj_12345678"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest project unarchive;",
        ),
        (
            &["machine", "add", "mini", "user@host"][..],
            Some(("VIBEST_SESSION_ID", "ses_agent1")),
            "Forbidden: an agent may not run vibest machine add;",
        ),
        (
            &["mcp", "add", "srv"][..],
            None,
            "McpConfigError: Provide either --url or a local command",
        ),
        (
            &["mcp", "call", "srv"][..],
            None,
            "McpConfigError: Specify <server> <tool> [json] or <server.tool> [json]",
        ),
        (
            &["mcp", "exec"][..],
            None,
            "McpConfigError: Provide JavaScript code or --file <script.js>",
        ),
        (
            &["automation", "create", "job"][..],
            None,
            "AutomationInvalidError: Specify exactly one trigger:",
        ),
    ] {
        let mut cmd = Command::new(BIN);
        cmd.args(argv)
            .env("VIBEST_CLI_EXEC", &missing)
            .env_remove("VIBEST_SESSION_ID");
        if let Some((k, v)) = extra_env {
            cmd.env(k, v);
        }
        let out = cmd.output().expect("run native wave 5.1b command");
        assert_eq!(out.status.code(), Some(1), "argv={argv:?}, out={out:?}");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.starts_with(expected_prefix),
            "argv={argv:?}, expected prefix {expected_prefix:?}, got {stderr:?}"
        );
    }
}
