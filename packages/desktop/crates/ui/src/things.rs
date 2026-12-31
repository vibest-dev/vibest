//! Generated from packages/ui/icons/icons.yaml; `pnpm --filter @vibest/ui design` writes it again.
//!
//! Things shown as a mark on a coloured tile: Vibest's own kinds, harnesses, file kinds and GitHub items.

use rune::Icon;

use crate::apps::Row;

macro_rules! mark {
    ($file:literal) => {
        Icon::svg(
            concat!("marks/", $file),
            include_str!(concat!("../../../../ui/icons/marks/", $file, ".svg")),
        )
    };
}

macro_rules! program_mark {
    ($file:literal) => {
        Icon::svg(
            concat!("programs/", $file),
            include_str!(concat!("../../../../ui/icons/programs/", $file, ".svg")),
        )
    };
}

macro_rules! things {
    ($(
        $name:ident (
            $id:literal,
            $label:literal,
            $commands:expr,
            $glyph:expr,
            $tile:literal,
            $ink:literal,
            $full:literal
        )
    )+) => {
        $(pub static $name: Row = Row::thing($id, $label, $commands, $glyph, $tile, $ink, $full);)+
    };
}

things! {
    VIBEST ("vibest", "Vibest", &[], mark!("vibest"), "#000000", "#ffffff", true)
    ISSUE ("issue", "Issue", &[], mark!("issue"), "#2563eb", "#ffffff", false)
    ATTENTION ("attention", "Attention", &[], mark!("attention"), "#ea580c", "#ffffff", false)
    AUTOMATION ("automation", "Automation", &[], mark!("automation"), "#4f46e5", "#ffffff", false)
    NOTES ("notes", "Notes", &[], mark!("notes"), "#b7791f", "#ffffff", false)
    MEMORY ("memory", "Memory", &[], mark!("memory"), "#db2777", "#ffffff", false)
    ARTIFACT ("artifact", "Artifact", &[], mark!("artifact"), "#0d9488", "#ffffff", false)
    CHANGES ("changes", "Changes", &[], mark!("changes"), "#16a34a", "#ffffff", false)
    PAGE ("page", "Page", &[], mark!("page"), "#0284c7", "#ffffff", false)
    PICTURE ("picture", "Picture", &[], mark!("picture"), "#9333ea", "#ffffff", false)
    FOLDER ("folder", "Folder", &[], mark!("folder"), "#64748b", "#ffffff", false)
    FILE ("file", "File", &[], mark!("file"), "#64748b", "#ffffff", false)
    MACHINE ("machine", "Computer", &[], mark!("machine"), "#334155", "#ffffff", false)
    CHAT ("chat", "Session", &[], mark!("chat"), "#0f766e", "#ffffff", false)
    TERMINAL ("terminal", "Terminal", &[], mark!("terminal"), "#1f1f1f", "#ffffff", false)
    CLAUDE ("claude", "Claude Code", &["claude-code", "claude-code/cli.js"], mark!("claude"), "#d97757", "#ffffff", false)
    CODEX ("codex", "Codex", &[], mark!("codex"), "#000000", "#ffffff", false)
    GROK ("grok", "Grok Build", &["grok-build"], mark!("grok"), "#000000", "#ffffff", false)
    PI ("pi", "Pi", &["pi-coding-agent/dist/cli.js"], mark!("pi"), "#000000", "#ffffff", false)
    OPENCODE ("opencode", "OpenCode", &[], mark!("opencode"), "#000000", "#ffffff", false)
    ANTIGRAVITY ("antigravity", "Antigravity", &["agy"], mark!("antigravity"), "#3186ff", "#ffffff", false)
    GEMINI ("gemini", "Gemini CLI", &[], mark!("gemini"), "#4893fc", "#ffffff", false)
    AMP ("amp", "Amp", &[], mark!("amp"), "#f34e3f", "#ffffff", false)
    GOOSE ("goose", "Goose", &[], mark!("goose"), "#000000", "#ffffff", false)
    KIMI ("kimi", "Kimi", &["kimi-code", "kimicodecli"], mark!("kimi"), "#1783ff", "#ffffff", false)
    COPILOT ("copilot", "Copilot", &["github-copilot"], mark!("copilot"), "#000000", "#ffffff", false)
    CURSOR ("cursor", "Cursor", &["agent", "cursor-agent"], mark!("cursor"), "#000000", "#ffffff", false)
    KIRO ("kiro", "Kiro", &["kiro-cli"], mark!("kiro"), "#9046ff", "#ffffff", false)
    QODER ("qoder", "Qoder", &["qodercli"], mark!("qoder"), "#000000", "#ffffff", false)
    CRUSH ("crush", "Crush", &[], mark!("crush"), "#ff388b", "#ffffff", false)
    SHELL ("shell", "Shell", &["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "powershell", "cmd", "elvish", "xonsh", "tcsh", "csh", "ksh", "ion"], mark!("shell"), "#1f1f1f", "#4ade80", false)
    AGENT ("agent", "Agent", &[], mark!("agent"), "#64748b", "#ffffff", false)
    MARKDOWN ("markdown", "Markdown", &[], mark!("markdown"), "#000000", "#ffffff", false)
    HTML ("html", "HTML", &[], mark!("html"), "#e34f26", "#ffffff", false)
    CSS ("css", "CSS", &[], mark!("css"), "#ffffff", "#663399", true)
    TYPESCRIPT ("typescript", "TypeScript", &[], program_mark!("tsc"), "#ffffff", "#3178c6", true)
    JAVASCRIPT ("javascript", "JavaScript", &[], mark!("javascript"), "#000000", "#f7df1e", true)
    JSON ("json", "JSON", &[], mark!("json"), "#000000", "#ffffff", false)
    PYTHON ("python", "Python", &[], program_mark!("python"), "#3776ab", "#ffffff", false)
    RUST ("rust", "Rust", &[], program_mark!("cargo"), "#000000", "#ffffff", false)
    GO ("go", "Go", &[], program_mark!("go"), "#00add8", "#ffffff", false)
    SWIFT ("swift", "Swift", &[], program_mark!("swift"), "#f05138", "#ffffff", false)
    BASH ("bash", "Shell script", &[], mark!("bash"), "#293137", "#ffffff", false)
    DOCKER ("docker", "Docker", &[], program_mark!("docker"), "#2496ed", "#ffffff", false)
    RUBY ("ruby", "Ruby", &[], program_mark!("ruby"), "#cc342d", "#ffffff", false)
    ZIG ("zig", "Zig", &[], program_mark!("zig"), "#f7a41d", "#ffffff", false)
    JAVA ("java", "Java", &[], program_mark!("java"), "#1c1d21", "#ffffff", false)
    KOTLIN ("kotlin", "Kotlin", &[], program_mark!("kotlin"), "#7f52ff", "#ffffff", false)
    DART ("dart", "Dart", &[], program_mark!("dart"), "#0175c2", "#ffffff", false)
    PHP ("php", "PHP", &[], program_mark!("php"), "#777bb4", "#ffffff", false)
    LUA ("lua", "Lua", &[], program_mark!("lua"), "#1c1d21", "#ffffff", false)
    PERL ("perl", "Perl", &[], program_mark!("perl"), "#0073a1", "#ffffff", false)
    SCALA ("scala", "Scala", &[], program_mark!("scala"), "#dc322f", "#ffffff", false)
    JULIA ("julia", "Julia", &[], program_mark!("julia"), "#9558b2", "#ffffff", false)
    OCAML ("ocaml", "OCaml", &[], program_mark!("ocaml"), "#ec6813", "#ffffff", false)
    ELIXIR ("elixir", "Elixir", &[], program_mark!("iex"), "#4b275f", "#ffffff", false)
    ERLANG ("erlang", "Erlang", &[], program_mark!("erl"), "#a90533", "#ffffff", false)
    HASKELL ("haskell", "Haskell", &[], program_mark!("ghci"), "#5d4f85", "#ffffff", false)
    R ("r", "R", &[], program_mark!("r"), "#276dc3", "#ffffff", false)
    NIX ("nix", "Nix", &[], program_mark!("nix"), "#5277c3", "#ffffff", false)
    ASTRO ("astro", "Astro", &[], program_mark!("astro"), "#bc52ee", "#ffffff", false)
    PULL_REQUEST_OPEN ("pull-request-open", "Pull request", &[], mark!("pull-request-open"), "#1f883d", "#ffffff", false)
    PULL_REQUEST_DRAFT ("pull-request-draft", "Draft pull request", &[], mark!("pull-request-draft"), "#59636e", "#ffffff", false)
    PULL_REQUEST_MERGED ("pull-request-merged", "Merged pull request", &[], mark!("pull-request-merged"), "#8250df", "#ffffff", false)
    PULL_REQUEST_CLOSED ("pull-request-closed", "Closed pull request", &[], mark!("pull-request-closed"), "#cf222e", "#ffffff", false)
    GITHUB_ISSUE_OPEN ("github-issue-open", "GitHub issue", &[], mark!("github-issue-open"), "#1f883d", "#ffffff", false)
    GITHUB_ISSUE_CLOSED ("github-issue-closed", "Closed GitHub issue", &[], mark!("github-issue-closed"), "#8250df", "#ffffff", false)
}

/// The harnesses and the shell.
pub static HARNESSES: [&Row; 16] = [
    &CLAUDE,
    &CODEX,
    &GROK,
    &PI,
    &OPENCODE,
    &ANTIGRAVITY,
    &GEMINI,
    &AMP,
    &GOOSE,
    &KIMI,
    &COPILOT,
    &CURSOR,
    &KIRO,
    &QODER,
    &CRUSH,
    &SHELL,
];

/// Every indexed thing.
pub static ALL: [&Row; 67] = [
    &VIBEST,
    &ISSUE,
    &ATTENTION,
    &AUTOMATION,
    &NOTES,
    &MEMORY,
    &ARTIFACT,
    &CHANGES,
    &PAGE,
    &PICTURE,
    &FOLDER,
    &FILE,
    &MACHINE,
    &CHAT,
    &TERMINAL,
    &CLAUDE,
    &CODEX,
    &GROK,
    &PI,
    &OPENCODE,
    &ANTIGRAVITY,
    &GEMINI,
    &AMP,
    &GOOSE,
    &KIMI,
    &COPILOT,
    &CURSOR,
    &KIRO,
    &QODER,
    &CRUSH,
    &SHELL,
    &AGENT,
    &MARKDOWN,
    &HTML,
    &CSS,
    &TYPESCRIPT,
    &JAVASCRIPT,
    &JSON,
    &PYTHON,
    &RUST,
    &GO,
    &SWIFT,
    &BASH,
    &DOCKER,
    &RUBY,
    &ZIG,
    &JAVA,
    &KOTLIN,
    &DART,
    &PHP,
    &LUA,
    &PERL,
    &SCALA,
    &JULIA,
    &OCAML,
    &ELIXIR,
    &ERLANG,
    &HASKELL,
    &R,
    &NIX,
    &ASTRO,
    &PULL_REQUEST_OPEN,
    &PULL_REQUEST_DRAFT,
    &PULL_REQUEST_MERGED,
    &PULL_REQUEST_CLOSED,
    &GITHUB_ISSUE_OPEN,
    &GITHUB_ISSUE_CLOSED,
];

/// A file name or extension rule that maps a path to its thing tile.
pub struct FileRule {
    pub names: &'static [&'static str],
    pub extensions: &'static [&'static str],
    pub thing: &'static Row,
}

pub static FILE_RULES: &[FileRule] = &[
    FileRule {
        names: &[],
        extensions: &["png", "jpg", "jpeg", "gif", "webp", "svg"],
        thing: &PICTURE,
    },
    FileRule {
        names: &[],
        extensions: &["md", "markdown", "mdx"],
        thing: &MARKDOWN,
    },
    FileRule {
        names: &[],
        extensions: &["html", "htm"],
        thing: &HTML,
    },
    FileRule {
        names: &[],
        extensions: &["css", "scss", "sass", "less"],
        thing: &CSS,
    },
    FileRule {
        names: &[],
        extensions: &["ts", "tsx", "mts", "cts"],
        thing: &TYPESCRIPT,
    },
    FileRule {
        names: &[],
        extensions: &["js", "jsx", "mjs", "cjs"],
        thing: &JAVASCRIPT,
    },
    FileRule {
        names: &[],
        extensions: &["json", "jsonc", "json5"],
        thing: &JSON,
    },
    FileRule {
        names: &[],
        extensions: &["py", "pyi"],
        thing: &PYTHON,
    },
    FileRule {
        names: &[],
        extensions: &["rs"],
        thing: &RUST,
    },
    FileRule {
        names: &[],
        extensions: &["go"],
        thing: &GO,
    },
    FileRule {
        names: &[],
        extensions: &["swift"],
        thing: &SWIFT,
    },
    FileRule {
        names: &[".zshrc", ".zprofile", ".zshenv", ".bashrc", ".bash_profile", ".profile"],
        extensions: &["sh", "zsh", "bash", "fish"],
        thing: &BASH,
    },
    FileRule {
        names: &["dockerfile"],
        extensions: &[],
        thing: &DOCKER,
    },
    FileRule {
        names: &[],
        extensions: &["rb"],
        thing: &RUBY,
    },
    FileRule {
        names: &[],
        extensions: &["zig"],
        thing: &ZIG,
    },
    FileRule {
        names: &[],
        extensions: &["java"],
        thing: &JAVA,
    },
    FileRule {
        names: &[],
        extensions: &["kt", "kts"],
        thing: &KOTLIN,
    },
    FileRule {
        names: &[],
        extensions: &["dart"],
        thing: &DART,
    },
    FileRule {
        names: &[],
        extensions: &["php"],
        thing: &PHP,
    },
    FileRule {
        names: &[],
        extensions: &["lua"],
        thing: &LUA,
    },
    FileRule {
        names: &[],
        extensions: &["pl", "pm"],
        thing: &PERL,
    },
    FileRule {
        names: &[],
        extensions: &["scala"],
        thing: &SCALA,
    },
    FileRule {
        names: &[],
        extensions: &["jl"],
        thing: &JULIA,
    },
    FileRule {
        names: &[],
        extensions: &["ml", "mli"],
        thing: &OCAML,
    },
    FileRule {
        names: &[],
        extensions: &["ex", "exs"],
        thing: &ELIXIR,
    },
    FileRule {
        names: &[],
        extensions: &["erl", "hrl"],
        thing: &ERLANG,
    },
    FileRule {
        names: &[],
        extensions: &["hs"],
        thing: &HASKELL,
    },
    FileRule {
        names: &[],
        extensions: &["r"],
        thing: &R,
    },
    FileRule {
        names: &[],
        extensions: &["nix"],
        thing: &NIX,
    },
    FileRule {
        names: &[],
        extensions: &["astro"],
        thing: &ASTRO,
    },
];

/// The thing tile for a file path, by file name or extension, else [`FILE`].
pub fn for_file(path: &str) -> &'static Row {
    let name = path.rsplit('/').next().unwrap_or(path);
    if let Some(rule) = FILE_RULES
        .iter()
        .find(|rule| rule.names.iter().any(|known| known.eq_ignore_ascii_case(name)))
    {
        return rule.thing;
    }
    if let Some((_, ext)) = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty())
        && let Some(rule) = FILE_RULES
            .iter()
            .find(|rule| rule.extensions.iter().any(|known| known.eq_ignore_ascii_case(ext)))
    {
        return rule.thing;
    }
    &FILE
}
