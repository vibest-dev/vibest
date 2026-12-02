use super::*;

fn help_names(args: &[&str]) -> Option<Vec<&'static str>> {
    match parse(args) {
        ParseOutcome::Help(path) => Some(path.into_iter().map(|spec| spec.name).collect()),
        _ => None,
    }
}

fn usage_messages(args: &[&str]) -> (Vec<&'static str>, Vec<String>) {
    match parse(args) {
        ParseOutcome::Usage { path, errors } => (
            path.into_iter().map(|spec| spec.name).collect(),
            errors.into_iter().map(|error| error.message).collect(),
        ),
        other => panic!("expected Usage for {args:?}, got {other:?}"),
    }
}

#[test]
fn parses_boolean_literals_and_safe_integers() {
    for truthy in ["true", "yes", "on", "1", "y"] {
        assert_eq!(parse_bool(truthy), Some(true));
    }
    for falsy in ["false", "no", "off", "0", "n"] {
        assert_eq!(parse_bool(falsy), Some(false));
    }
    for invalid in ["True", "FALSE", "Yes", "2", "", "true "] {
        assert_eq!(parse_bool(invalid), None);
    }

    assert_eq!(parse_int("0"), Ok(0));
    assert_eq!(parse_int("-5"), Ok(-5));
    assert_eq!(parse_int("+42"), Ok(42));
    assert_eq!(parse_int("10.0"), Ok(10));
    assert_eq!(parse_int("1e3"), Ok(1000));
    assert_eq!(parse_int("9007199254740991"), Ok(9_007_199_254_740_991));
    assert_eq!(parse_int("-9007199254740991"), Ok(-9_007_199_254_740_991));
    assert_eq!(parse_int("9007199254740992"), Err("Expected an integer"));
    assert_eq!(parse_int("-9007199254740992"), Err("Expected an integer"));
    assert_eq!(parse_int("1.5"), Err("Expected an integer"));
    assert_eq!(parse_int("1e309"), Err("Expected an integer"));
    assert_eq!(
        parse_int("1."),
        Err("Expected a string representing a finite number")
    );
    assert_eq!(
        parse_int("abc"),
        Err("Expected a string representing a finite number")
    );
    assert_eq!(
        parse_int(""),
        Err("Expected a string representing a finite number")
    );
    assert_eq!(
        parse_int("0x10"),
        Err("Expected a string representing a finite number")
    );
}

#[test]
fn parses_help_paths_aliases_short_clusters_and_precedence() {
    assert_eq!(help_names(&["--help"]), Some(vec!["vibest"]));
    assert_eq!(help_names(&["-h"]), Some(vec!["vibest"]));
    assert_eq!(help_names(&["ls", "--help"]), Some(vec!["vibest", "ls"]));
    assert_eq!(help_names(&["--help", "ls"]), Some(vec!["vibest", "ls"]));
    assert_eq!(help_names(&["ls", "-ah"]), Some(vec!["vibest", "ls"]));
    assert_eq!(
        help_names(&["task", "update", "-h"]),
        Some(vec!["vibest", "task", "update"])
    );
    assert_eq!(
        help_names(&["upgrade", "--help"]),
        Some(vec!["vibest", "update"])
    );
    assert_eq!(
        help_names(&["mcp", "rm", "--help"]),
        Some(vec!["vibest", "mcp", "remove"])
    );
    assert_eq!(
        help_names(&["mcp", "auth", "start", "-h"]),
        Some(vec!["vibest", "mcp", "auth", "start"])
    );
    assert_eq!(
        help_names(&["connect", "--help"]),
        Some(vec!["vibest", "connect"])
    );
    assert_eq!(
        help_names(&["herdr", "startup", "--help"]),
        Some(vec!["vibest", "herdr", "startup"])
    );
    assert_eq!(
        help_names(&["--new", "ls", "--help"]),
        Some(vec!["vibest", "ls"])
    );
    assert_eq!(
        help_names(&["--new", "y", "ls", "--help"]),
        Some(vec!["vibest", "ls"])
    );
    assert_eq!(
        help_names(&["--new", "True", "ls", "--help"]),
        Some(vec!["vibest"])
    );
    assert_eq!(help_names(&["nonexistent", "--help"]), Some(vec!["vibest"]));
    assert_eq!(
        help_names(&["skill", "list", "--help"]),
        Some(vec!["vibest", "skill"])
    );
    assert_eq!(
        help_names(&["ls", "--unknown", "--help"]),
        Some(vec!["vibest", "ls"])
    );
    assert_eq!(help_names(&["ls", "-xh"]), Some(vec!["vibest", "ls"]));
    assert_eq!(
        help_names(&["--completions", "zsh", "--help"]),
        Some(vec!["vibest"])
    );
    assert_eq!(help_names(&["--no-help"]), Some(vec!["vibest"]));
    assert_eq!(help_names(&["--help=true"]), Some(vec!["vibest"]));
    assert_eq!(help_names(&["--help", "false"]), Some(vec!["vibest"]));

    assert!(matches!(
        parse(&["send", "ses_1", "--", "--help"]),
        ParseOutcome::Command(_)
    ));
    assert!(matches!(
        parse(&["send", "ses_1", "--", "-h"]),
        ParseOutcome::Command(_)
    ));
}

#[test]
fn renders_exact_usage_errors_and_suggestions() {
    assert_eq!(
        usage_messages(&["skill", "list"]),
        (
            vec!["vibest", "skill"],
            vec![
                "Unknown subcommand \"list\" for \"vibest skill\"\n\n  Did you mean this?\n    ls"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["ls", "--al"]),
        (
            vec!["vibest", "ls"],
            vec![
                "Unrecognized flag: --al in command vibest ls\n\n  Did you mean this?\n    --all\n    -a"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["--help", "--help"]),
        (
            vec!["vibest"],
            vec![
                "Invalid value for flag --help: \"2 occurrences\". Expected: at most 1 value"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["ls", "--no-all=false"]),
        (
            vec!["vibest", "ls"],
            vec![
                "Invalid value for flag --all: \"false\". Expected: omit the value and use --no-all=false by itself to set --all to false"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["ls", "--no-all", "true"]),
        (
            vec!["vibest", "ls"],
            vec![
                "Invalid value for flag --all: \"true\". Expected: omit the value and use --no-all by itself to set --all to false"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["peek", "-n", "abc"]),
        (
            vec!["vibest", "peek"],
            vec!["Missing required argument: id".to_string()]
        )
    );
    assert_eq!(
        usage_messages(&["send", "ses_1", "--machine", "a", "--machine", "b"]),
        (
            vec!["vibest", "send"],
            vec![
                "Invalid value for flag --machine: \"2 occurrences\". Expected: at most 1 value"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["project", "create"]),
        (
            vec!["vibest", "project", "create"],
            vec!["Missing required argument: directory".to_string()]
        )
    );
    assert_eq!(
        usage_messages(&["project", "create", "dir1"]),
        (
            vec!["vibest", "project", "create"],
            vec!["Missing required flag: --from".to_string()]
        )
    );
    assert_eq!(
        usage_messages(&["--completions"]),
        (
            vec!["vibest"],
            vec![
                "Missing value for flag --completions. Expected: bash | zsh | fish | powershell | sh | pwsh"
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["--completions", "tcsh"]),
        (
            vec!["vibest"],
            vec![
                "Invalid value for flag --completions: \"tcsh\". Expected: \"bash\" | \"zsh\" | \"fish\" | \"powershell\" | \"sh\" | \"pwsh\""
                    .to_string()
            ]
        )
    );
    assert_eq!(
        usage_messages(&["ls", "a", "b"]),
        (
            vec!["vibest", "ls"],
            vec!["Unexpected positional arguments: \"a\", \"b\"".to_string()]
        )
    );
    assert_eq!(
        usage_messages(&["ls", "--log-level", "bogus"]),
        (
            vec!["vibest", "ls"],
            vec![
                "Invalid value for flag --log-level: \"bogus\". Expected: \"all\" | \"trace\" | \"debug\" | \"info\" | \"warn\" | \"warning\" | \"error\" | \"fatal\" | \"none\""
                    .to_string()
            ]
        )
    );
}

#[test]
fn parses_aliases_booleans_choices_ints_repeated_and_double_dash() {
    let parsed = parse_command(&["upgrade", "--yes=true", "--no-beta"]).expect("upgrade");
    assert_eq!(parsed.subcommand_names(), vec!["update"]);
    assert!(parsed.values.flag_bool("yes"));
    assert!(!parsed.values.flag_bool("beta"));

    let parsed = parse_command(&["ls", "--all=false"]).expect("ls --all=false");
    assert!(!parsed.values.flag_bool("all"));
    let parsed = parse_command(&["ls", "-a", "y"]).expect("ls -a y");
    assert!(parsed.values.flag_bool("all"));
    let parsed = parse_command(&["ls", "--no-all"]).expect("ls --no-all");
    assert!(!parsed.values.flag_bool("all"));

    let parsed = parse_command(&["peek", "ses_1", "-n=-5"]).expect("peek negative");
    assert_eq!(parsed.values.arg_string("id").as_deref(), Some("ses_1"));
    assert_eq!(parsed.values.flag_int("lines"), Some(-5));

    let parsed = parse_command(&[
        "task",
        "create",
        "--status",
        "in_progress",
        "--session",
        "s1",
        "--session=s2",
        "--",
        "-leading",
    ])
    .expect("task create");
    assert_eq!(parsed.subcommand_names(), vec!["task", "create"]);
    assert_eq!(
        parsed.values.arg_string("title").as_deref(),
        Some("-leading")
    );
    assert_eq!(
        parsed.values.flag_string("status").as_deref(),
        Some("in_progress")
    );
    assert_eq!(parsed.values.flag_list("session"), vec!["s1", "s2"]);

    let parsed = parse_command(&["harness", "models", "pi", "--harness", "claude"])
        .expect("same flag and arg name");
    assert_eq!(parsed.values.arg_string("harness").as_deref(), Some("pi"));
    assert_eq!(
        parsed.values.flag_string("harness").as_deref(),
        Some("claude")
    );

    let parsed = parse_command(&["send", "ses_1", "-"]).expect("send stdin");
    assert_eq!(parsed.values.arg_string("id").as_deref(), Some("ses_1"));
    assert_eq!(parsed.values.arg_string("message").as_deref(), Some("-"));
}

#[test]
fn parses_completions_and_intentional_fallbacks() {
    for (input, expected) in [
        (&["--completions", "bash"][..], Shell::Bash),
        (&["--completions", "zsh"], Shell::Zsh),
        (&["--completions", "fish"], Shell::Fish),
        (&["--completions", "powershell"], Shell::Powershell),
        (&["--completions", "sh"], Shell::Sh),
        (&["--completions", "pwsh"], Shell::Pwsh),
        (&["--completions=zsh"], Shell::Zsh),
        (&["ls", "--completions", "fish"], Shell::Fish),
        (&["--completions", "zsh", "--unknown"], Shell::Zsh),
    ] {
        assert_eq!(parse(input), ParseOutcome::Completions(expected));
    }

    for fallback in [
        &["--wizard"][..],
        &["--completions", "zsh", "--wizard"],
        &["--log-level", "debug"],
        &["ls", "--log-level", "debug"],
        &["--version", "--extra"],
    ] {
        assert_eq!(
            parse(fallback),
            ParseOutcome::Fallback,
            "expected fallback for {fallback:?}"
        );
    }
}
