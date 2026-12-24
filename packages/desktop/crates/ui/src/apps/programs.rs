//! From the present client, apps/vibest-desktop/crates/app/src/icons/programs.rs at 03220b032; changed: Rune's icons.
//!
//! The programs people run in a terminal, and the way from a command line to a row.

use rune::Icon;

use super::{ROWS, Row, find, row, row_of};

macro_rules! glyph {
    ($file:literal) => {
        Icon::svg(
            concat!("programs/", $file),
            include_str!(concat!("../../assets/apps/programs/", $file, ".svg")),
        )
    };
}

/// The commands of the shell's row.
pub(super) const SHELLS: &[&str] = &[
    "zsh",
    "bash",
    "fish",
    "sh",
    "dash",
    "nu",
    "pwsh",
    "powershell",
    "cmd",
    "elvish",
    "xonsh",
    "tcsh",
    "csh",
    "ksh",
    "ion",
];

/// Programs that run another one: a tool's own script, or a command given to them.
const INTERPRETERS: &[&str] = &[
    "node", "bun", "bunx", "deno", "python", "python3", "npx", "pnpm", "yarn", "uv", "uvx", "ruby", "bundle", "env",
    "sudo", "nice", "time", "watch", "nodemon",
];

/// In a brand's own colour, else on a dark card.
#[rustfmt::skip]
pub static PROGRAMS: [Row; 107] = [
    row("pig", "PiG", &[], glyph!("pig"), "#1c1d21", "#ffffff"),
    row("dsh-tui", "DeepSeek Harness", &[], glyph!("dsh-tui"), "#1c1d21", "#ffffff"),
    row("hermes", "Hermes", &[], glyph!("hermes"), "#1c1d21", "#ffffff"),
    row("mastracode", "Mastra Code", &[], glyph!("mastracode"), "#1c1d21", "#ffffff"),
    row("muse", "Muse", &[], glyph!("muse"), "#1c1d21", "#ffffff"),
    row("command-code", "Command Code", &[], glyph!("command-code"), "#1c1d21", "#ffffff"),
    row("prime-agent", "Prime", &[], glyph!("prime-agent"), "#1c1d21", "#ffffff"),
    row("ollama", "Ollama", &[], glyph!("ollama"), "#1c1d21", "#ffffff"),
    row("omp", "oh-my-pi", &["oh-my-pi"], glyph!("omp"), "#1c1d21", "#ffffff"),
    row("program", "Program", &[], glyph!("program"), "#1c1d21", "#d6d8db"),
    row("vim", "Vim", &["vi", "view"], glyph!("vim"), "#019733", "#ffffff"),
    row("nvim", "Neovim", &[], glyph!("nvim"), "#57a143", "#ffffff"),
    row("hx", "Helix", &["helix"], glyph!("hx"), "#281733", "#ffffff"),
    row("emacs", "Emacs", &[], glyph!("emacs"), "#7f5ab6", "#ffffff"),
    row("nano", "nano", &[], glyph!("nano"), "#1c1d21", "#d6d8db"),
    row("less", "Pager", &["more", "man", "bat"], glyph!("less"), "#1c1d21", "#d6d8db"),
    row("lazygit", "Git Changes", &["gitui", "tig"], glyph!("lazygit"), "#3f8f4f", "#ffffff"),
    row("git", "Git", &[], glyph!("git"), "#f03c2e", "#ffffff"),
    row("gh", "GitHub", &[], glyph!("gh"), "#1c1d21", "#ffffff"),
    row("glab", "GitLab", &[], glyph!("glab"), "#fc6d26", "#ffffff"),
    row("htop", "Activity", &["btop", "top", "btm", "glances"], glyph!("htop"), "#1f6f43", "#a7f3c4"),
    row("ssh", "SSH", &["mosh", "et"], glyph!("ssh"), "#5b4bd6", "#ffffff"),
    row("tmux", "tmux", &["zellij", "screen"], glyph!("tmux"), "#1bb91f", "#ffffff"),
    row("rg", "Search", &["grep", "fzf", "fd", "find"], glyph!("rg"), "#1c1d21", "#d6d8db"),
    row("curl", "curl", &["wget", "http", "httpie", "xh"], glyph!("curl"), "#073551", "#ffffff"),
    row("ffmpeg", "FFmpeg", &[], glyph!("ffmpeg"), "#007808", "#ffffff"),
    row("make", "Make", &["just", "ninja"], glyph!("make"), "#1c1d21", "#d6d8db"),
    row("cmake", "CMake", &[], glyph!("cmake"), "#064f8c", "#ffffff"),
    row("jupyter", "Jupyter", &[], glyph!("jupyter"), "#f37626", "#ffffff"),
    row("node", "Node", &[], glyph!("node"), "#5fa04e", "#ffffff"),
    row("bun", "Bun", &["bunx"], glyph!("bun"), "#1c1d21", "#ffffff"),
    row("deno", "Deno", &[], glyph!("deno"), "#1c1d21", "#ffffff"),
    row("python", "Python", &["python3", "ipython", "pip", "pip3"], glyph!("python"), "#3776ab", "#ffffff"),
    row("uv", "uv", &["uvx"], glyph!("uv"), "#de5fe9", "#ffffff"),
    row("poetry", "Poetry", &[], glyph!("poetry"), "#60a5fa", "#ffffff"),
    row("ruby", "Ruby", &["irb", "bundle", "gem", "rails"], glyph!("ruby"), "#cc342d", "#ffffff"),
    row("go", "Go", &[], glyph!("go"), "#00add8", "#ffffff"),
    row("cargo", "Cargo", &["rustc", "rustup"], glyph!("cargo"), "#1c1d21", "#ffffff"),
    row("java", "Java", &["javac", "jshell"], glyph!("java"), "#1c1d21", "#ffffff"),
    row("gradle", "Gradle", &["gradlew"], glyph!("gradle"), "#02303a", "#ffffff"),
    row("mvn", "Maven", &["mvnw"], glyph!("mvn"), "#c71a36", "#ffffff"),
    row("dotnet", ".NET", &[], glyph!("dotnet"), "#512bd4", "#ffffff"),
    row("php", "PHP", &["artisan"], glyph!("php"), "#777bb4", "#ffffff"),
    row("composer", "Composer", &[], glyph!("composer"), "#885630", "#ffffff"),
    row("iex", "Elixir", &["elixir", "mix"], glyph!("iex"), "#4b275f", "#ffffff"),
    row("erl", "Erlang", &[], glyph!("erl"), "#a90533", "#ffffff"),
    row("ghci", "Haskell", &["ghc", "stack", "cabal"], glyph!("ghci"), "#5d4f85", "#ffffff"),
    row("ocaml", "OCaml", &["utop", "dune", "opam"], glyph!("ocaml"), "#ec6813", "#ffffff"),
    row("zig", "Zig", &[], glyph!("zig"), "#f7a41d", "#ffffff"),
    row("swift", "Swift", &[], glyph!("swift"), "#f05138", "#ffffff"),
    row("kotlin", "Kotlin", &["kotlinc"], glyph!("kotlin"), "#7f52ff", "#ffffff"),
    row("scala", "Scala", &["sbt"], glyph!("scala"), "#dc322f", "#ffffff"),
    row("lua", "Lua", &["luajit"], glyph!("lua"), "#1c1d21", "#ffffff"),
    row("perl", "Perl", &[], glyph!("perl"), "#0073a1", "#ffffff"),
    row("R", "R", &["Rscript"], glyph!("r"), "#276dc3", "#ffffff"),
    row("julia", "Julia", &[], glyph!("julia"), "#9558b2", "#ffffff"),
    row("dart", "Dart", &[], glyph!("dart"), "#0175c2", "#ffffff"),
    row("flutter", "Flutter", &[], glyph!("flutter"), "#02569b", "#ffffff"),
    row("tsc", "TypeScript", &["tsx", "ts-node"], glyph!("tsc"), "#3178c6", "#ffffff"),
    row("npm", "npm", &["npx"], glyph!("npm"), "#cb3837", "#ffffff"),
    row("pnpm", "pnpm", &[], glyph!("pnpm"), "#f69220", "#ffffff"),
    row("yarn", "Yarn", &[], glyph!("yarn"), "#2c8ebb", "#ffffff"),
    row("vite", "Vite", &[], glyph!("vite"), "#9135ff", "#ffffff"),
    row("next", "Next.js", &[], glyph!("next"), "#1c1d21", "#ffffff"),
    row("astro", "Astro", &[], glyph!("astro"), "#bc52ee", "#ffffff"),
    row("nuxt", "Nuxt", &["nuxi"], glyph!("nuxt"), "#00dc82", "#ffffff"),
    row("turbo", "Turborepo", &[], glyph!("turbo"), "#ff1e56", "#ffffff"),
    row("webpack", "webpack", &[], glyph!("webpack"), "#8dd6f9", "#1a1a1a"),
    row("esbuild", "esbuild", &[], glyph!("esbuild"), "#ffcf00", "#1a1a1a"),
    row("vitest", "Vitest", &[], glyph!("vitest"), "#00ff74", "#1a1a1a"),
    row("jest", "Jest", &[], glyph!("jest"), "#c21325", "#ffffff"),
    row("pytest", "pytest", &[], glyph!("pytest"), "#0a9edc", "#ffffff"),
    row("eslint", "ESLint", &[], glyph!("eslint"), "#4b32c3", "#ffffff"),
    row("prettier", "Prettier", &[], glyph!("prettier"), "#f7b93e", "#1a1a1a"),
    row("biome", "Biome", &[], glyph!("biome"), "#60a5fa", "#ffffff"),
    row("ruff", "Ruff", &[], glyph!("ruff"), "#d7ff64", "#1a1a1a"),
    row("expo", "Expo", &[], glyph!("expo"), "#1c2024", "#ffffff"),
    row("tauri", "Tauri", &[], glyph!("tauri"), "#24c8d8", "#ffffff"),
    row("electron", "Electron", &[], glyph!("electron"), "#47848f", "#ffffff"),
    row("prisma", "Prisma", &[], glyph!("prisma"), "#2d3748", "#ffffff"),
    row("supabase", "Supabase", &[], glyph!("supabase"), "#3fcf8e", "#ffffff"),
    row("django-admin", "Django", &[], glyph!("django-admin"), "#092e20", "#ffffff"),
    row("flask", "Flask", &[], glyph!("flask"), "#3babc3", "#ffffff"),
    row("fastapi", "FastAPI", &[], glyph!("fastapi"), "#009688", "#ffffff"),
    row("psql", "PostgreSQL", &["postgres"], glyph!("psql"), "#4169e1", "#ffffff"),
    row("mysql", "MySQL", &["mariadb"], glyph!("mysql"), "#4479a1", "#ffffff"),
    row("sqlite3", "SQLite", &["sqlite"], glyph!("sqlite3"), "#003b57", "#ffffff"),
    row("redis-cli", "Redis", &["redis-server"], glyph!("redis-cli"), "#ff4438", "#ffffff"),
    row("mongosh", "MongoDB", &["mongo"], glyph!("mongosh"), "#47a248", "#ffffff"),
    row("docker", "Docker", &["docker-compose", "lazydocker"], glyph!("docker"), "#2496ed", "#ffffff"),
    row("podman", "Podman", &[], glyph!("podman"), "#892ca0", "#ffffff"),
    row("kubectl", "Kubernetes", &["k9s", "minikube", "kind"], glyph!("kubectl"), "#326ce5", "#ffffff"),
    row("helm", "Helm", &[], glyph!("helm"), "#0f1689", "#ffffff"),
    row("terraform", "Terraform", &["tofu"], glyph!("terraform"), "#844fba", "#ffffff"),
    row("ansible", "Ansible", &["ansible-playbook"], glyph!("ansible"), "#ee0000", "#ffffff"),
    row("gcloud", "Google Cloud", &[], glyph!("gcloud"), "#4285f4", "#ffffff"),
    row("vercel", "Vercel", &[], glyph!("vercel"), "#1c1d21", "#ffffff"),
    row("netlify", "Netlify", &[], glyph!("netlify"), "#00c7b7", "#ffffff"),
    row("wrangler", "Cloudflare", &[], glyph!("wrangler"), "#f38020", "#ffffff"),
    row("fly", "Fly.io", &["flyctl"], glyph!("fly"), "#24175b", "#ffffff"),
    row("caddy", "Caddy", &[], glyph!("caddy"), "#1f88c0", "#ffffff"),
    row("nginx", "nginx", &[], glyph!("nginx"), "#009639", "#ffffff"),
    row("nix", "Nix", &["nix-shell", "nixos-rebuild"], glyph!("nix"), "#5277c3", "#ffffff"),
    row("brew", "Homebrew", &[], glyph!("brew"), "#fbb040", "#1a1a1a"),
    row("apt", "apt", &["apt-get", "dpkg"], glyph!("apt"), "#a81d33", "#ffffff"),
    row("dnf", "dnf", &["rpm-ostree"], glyph!("dnf"), "#51a2da", "#ffffff"),
    row("pacman", "pacman", &["yay", "paru"], glyph!("pacman"), "#1793d1", "#ffffff"),
];

/// The name a command is known by: its file, without the dash of a login shell.
fn name_of(command: &str) -> &str {
    let file = command.rsplit('/').next().unwrap_or(command);
    file.trim_start_matches('-')
}

fn has(list: &[&str], name: &str) -> bool {
    list.iter().any(|word| word.eq_ignore_ascii_case(name))
}

/// The program that a word after an interpreter is: a command's name, a script's without its extension, or a file of a
/// row's that has only its path to tell it by.
fn script(word: &str) -> Option<&'static Row> {
    let name = name_of(word);
    let stem = [".js", ".mjs", ".cjs", ".ts", ".py", ".rb"]
        .iter()
        .find_map(|extension| name.strip_suffix(extension))
        .unwrap_or(name);
    let ends = |row: &&Row| {
        let mut paths = row.commands.iter().filter(|command| command.contains('/'));
        paths.any(|path| word.ends_with(*path))
    };
    find(stem)
        .filter(|row| !has(INTERPRETERS, row.id))
        .or_else(|| ROWS.iter().find(ends))
}

/// What a terminal runs, by the command line of its foreground process.
pub fn program(argv: &[String]) -> &'static Row {
    let [command, args @ ..] = argv else {
        return row_of("shell");
    };
    let command = name_of(command);
    if has(SHELLS, command) {
        // herdr-app starts a command in the person's shell: `zsh -lic '"$@"; exec "$0" -li' zsh <command>`, in fish
        // `command $argv[2..]; exec $argv[1] -li`.
        return match args {
            [flags, line, _, started @ ..]
                if flags.ends_with('c')
                    && !started.is_empty()
                    && (line.contains("\"$@\"") || line.starts_with("command $argv[2..];")) =>
            {
                program(started)
            }
            _ => row_of("shell"),
        };
    }
    let started = match has(INTERPRETERS, command) {
        true => args
            .iter()
            .filter(|word| !word.starts_with('-'))
            .find_map(|word| script(word)),
        false => None,
    };
    started.or_else(|| find(command)).unwrap_or_else(|| row_of("program"))
}
