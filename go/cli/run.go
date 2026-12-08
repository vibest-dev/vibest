package cli

import (
	"errors"
	"strings"
)

func runCommand() *Command {
	return &Command{
		Name:      "run",
		About:     "Start a session on a task and print its id",
		LongAbout: "Start a session on a task and print its id. Only an agent in a session runs this; a person opens a session with bare vibest. Leave the harness out to use your own harness, provider and model. An execution end sends nothing: the session messages with vibest send, and its latest reply is vibest result. Each session gets its own worktree, detached and on no branch; in a project of several repositories, one worktree of each, side by side. Do not tell the session to make its own worktree, clone or copy. A plugin's harness choice shows on the session in vibest ls",
		Args: []*Arg{
			{ID: "words", Help: "The harness, then the prompt. Leave the harness out to use your harness, provider and model. Name a harness to switch; then leave --provider and --model out for that harness's default. The prompt is literal text, or - for stdin. Put -- before a prompt that starts with -", ValueName: "PROMPT", Action: Append, Min: 1, Max: 2, Required: true},
			{ID: "title", Long: "title", Help: "A few words for what the agent does: its pane title, and the line its results show. Default: the start of the task", ValueName: "TITLE"},
			{ID: "provider", Long: "provider", Help: "The provider. With the harness left out, leave this out to use the caller's provider. With a harness named, leave it out for that harness's default. A harness with no provider option refuses it", ValueName: "PROVIDER"},
			{ID: "model", Long: "model", Help: "The model. With the harness left out, leave this out to use the caller's model. With a harness named, leave it out for that harness's default. See vibest harness models", ValueName: "MODEL"},
			{ID: "envs", Long: "env", Help: "KEY=VALUE for the harness, for a start that happens now. Never saved: a run that would wait for a free slot is refused, and a later resume starts without it", ValueName: "key=value", Action: Append, Validate: parseEnv},
			{ID: "worktree", Long: "worktree", Help: "Use that session's directory instead of a new worktree; --runtime and --session still place the pane, and --machine is refused because the directory stays on this machine", ValueName: "WORKTREE"},
			{ID: "split", Long: "split", Help: "Open the pane as a split of that session's pane, in its runtime unless --runtime names the same one; --session, --machine, another runtime, and a runtime with no split are refused", ValueName: "SPLIT"},
			{ID: "runtime", Long: "runtime", Help: "The terminal runtime for this session. Default: the --split session's, otherwise its parent's", ValueName: "RUNTIME"},
			{ID: "machine", Long: "machine", Help: "Run it on another machine (vibest machine ls), in that machine's checkout of this repository at this commit. Results come to this project's session, or stay for vibest result <id> when there is none", ValueName: "MACHINE", Validate: nonEmpty},
			{ID: "project", Long: "project", Help: "With --machine: the project of that machine to run in, by its id (or a unique prefix of at least 8 characters) or its folder name; it must still hold this project's repositories at these commits. Needed when that machine has several such projects", ValueName: "PROJECT"},
			{ID: "agent", Long: "agent", Help: "The agent definition: its system prompt and tool rules. An unknown id lists the registered ones. Leave it out for the default", ValueName: "AGENT"},
			{ID: "files", Long: "file", Help: "Attach this file. It is copied into the project folder for the new session, and the task's message names the copy in an <attachment> tag, outside the task text. Repeat for each file. A file over 10 MiB, or one that cannot be read, refuses the run", ValueName: "FILES", Action: Append},
			{ID: "from", Long: "from", Help: "Allow this session to send messages to the new session. Repeat for each session", ValueName: "FROM", Action: Append},
			{ID: "to", Long: "to", Help: "Allow the new session to send messages to this session. Repeat for each session", ValueName: "TO", Action: Append},
			{ID: "with", Long: "with", Help: "Allow bidirectional messages between this session and the new session. Repeat for each session", ValueName: "WITH", Action: Append},
			{ID: "issue", Long: "issue", Help: "A project issue (1, I-1 or an iss_ id prefix) to put the new session on: it sees the issue in its session facts and gets VIBEST_ISSUE_ID. Without it the new session is on no issue", ValueName: "ISSUE"},
			{ID: "session", Long: "session", Help: "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal", ValueName: "SESSION"},
		},
		Run: runRun,
	}
}

func runRun(m *Matches) int {
	return notPorted(m)
}

func parseEnv(raw string) error {
	key, value, ok := strings.Cut(raw, "=")
	if !ok {
		return errors.New("expected KEY=VALUE, got " + raw)
	}
	if key == "" || value == "" {
		return errors.New("both KEY and VALUE must be non-empty, got " + raw)
	}
	return nil
}
