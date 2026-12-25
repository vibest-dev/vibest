package cli

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func runCommand() *Command {
	return &Command{
		Name:      "run",
		About:     "Start a session on a task and print its id",
		LongAbout: "Start a session on a task and print its id. Only an agent in a session runs this; a person opens a session with bare vibest. Leave --harness out to use your own harness, provider and model. An execution end sends nothing: the session messages with vibest send, and its latest reply is vibest result. Each session gets its own worktree, detached and on no branch; in a project of several repositories, one worktree of each, side by side; in a project that is not a git repository, no worktree: every session works in the project's directory. Do not tell the session to make its own worktree, clone or copy. A plugin's harness choice shows on the session in vibest ls",
		Args: []*Arg{
			{ID: "prompt", Help: "The prompt: literal text, or - for stdin. Put -- before a prompt that starts with -", ValueName: "prompt", Required: true},
			{ID: "harness", Long: "harness", Help: "The harness, as vibest harness ls names it. Leave it out to use your harness, provider and model; name one to switch, and leave --provider and --model out for its default", ValueName: "harness"},
			{ID: "title", Long: "title", Help: "A few words for what the agent does: its pane title, and the line its results show. Default: the start of the task", ValueName: "title"},
			{ID: "provider", Long: "provider", Help: "The provider. With --harness left out, leave this out to use the caller's provider. With --harness named, leave it out for that harness's default. A harness with no provider option refuses it", ValueName: "provider"},
			{ID: "model", Long: "model", Help: "The model. With --harness left out, leave this out to use the caller's model. With --harness named, leave it out for that harness's default. See vibest harness models <harness>", ValueName: "model"},
			{ID: "envs", Long: "env", Help: "KEY=VALUE for the harness, for a start that happens now. Never saved: a run that would wait for a free slot is refused, and a later resume starts without it", ValueName: "key=value", Action: Append, Validate: parseEnv},
			{ID: "worktree_base", Long: "worktree-base", Help: "Start the new worktree from this branch, tag or commit. A branch of a remote, such as origin/main, is fetched first. Default: the commit the project's checkout is on. Refused with --worktree, which makes no new worktree, in a project of several repositories, and in one that is not a git repository", ValueName: "branch"},
			{ID: "worktree", Long: "worktree", Help: "Use that session's directory instead of a new worktree; --runtime and --runtime-session still place the pane, and --environment is refused because the directory stays in this environment", ValueName: "session"},
			{ID: "split", Long: "split", Help: "Open the pane as a split of that session's pane, in its runtime unless --runtime names the same one; --runtime-session, --environment, another runtime, and a runtime with no split are refused", ValueName: "session"},
			{ID: "runtime", Long: "runtime", Help: "The terminal runtime for this session. Default: the --split session's, otherwise its parent's", ValueName: "runtime"},
			{ID: "environmentId", Long: "environment", Help: "Run it in another environment, by its name or UUID (vibest environment ls), in its checkout of this repository at this commit. Read its latest reply with vibest result --environment <environment-id> <id>", ValueName: "environment", Validate: environmentValue, Environments: savedEnvironments},
			{ID: "project", Long: "project", Help: "With --environment: the project in that environment to run in, by its id (or a unique prefix of at least 8 characters) or its folder name; it must still hold this project's repositories at these commits. Needed when that environment has several such projects", ValueName: "project"},
			{ID: "agent", Long: "agent", Help: "The agent definition: its system prompt and tool rules. An unknown id lists the registered ones. Leave it out for the default", ValueName: "agent"},
			{ID: "files", Long: "file", Help: "Attach this file. It is copied into the project folder for the new session, and the task's message names the copy in an <attachment> tag, outside the task text. Repeat for each file. A file over 10 MiB, or one that cannot be read, refuses the run", ValueName: "file", Action: Append},
			{ID: "from", Long: "from", Help: "Allow this session to send messages to the new session. Repeat for each session. " + sessionRefHelp, ValueName: "json", Action: Append},
			{ID: "to", Long: "to", Help: "Allow the new session to send messages to this session. Repeat for each session. " + sessionRefHelp, ValueName: "json", Action: Append},
			{ID: "with", Long: "with", Help: "Allow bidirectional messages between this session and the new session. Repeat for each session. " + sessionRefHelp, ValueName: "json", Action: Append},
			{ID: "issue", Long: "issue", Help: "Link the new session to a project issue here (1, I-1 or an iss_ id prefix). A local session sees the issue in its Session section. A session in another environment is linked here but does not receive the issue. Without this flag the new session is on no issue", ValueName: "issue"},
			{ID: "runtime_session", Long: "runtime-session", Help: "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal", ValueName: "runtime-session"},
		},
		Check:   calledFromSession,
		Run:     runRun,
		Returns: []string{"session.run"},
	}
}

const fileCap = 10 * 1024 * 1024

var noCallingSession = guidance("NoCallingSession", "vibest run is run by an agent in a session, and this caller is not one", "To start working, run `vibest` in a terminal.", "user")

func calledFromSession() error {
	if _, ok := sock.AgentSessionFromEnv(); !ok {
		return errors.New(noCallingSession)
	}
	return nil
}

func runRun(m *Matches) int {
	given, _ := m.Value("prompt")
	prompt, err := readTextInput(given, "prompt")
	if err != nil {
		return exitWith(err)
	}
	cwd, err := syscall.Getwd()
	if err != nil {
		return exitText(noCurrentDir)
	}
	attachments, err := readAttachments(cwd, m.Values("files"))
	if err != nil {
		return exitWith(err)
	}
	caller, ok := callerOf(m)
	if !ok {
		return exitText(noCurrentDir)
	}
	payload := buildRunRequest(m, prompt, attachments, callerEnvFrom(os.Environ()))
	if payload.From, err = sessionRefs(m.Values("from")); err != nil {
		return invalidInput(m, "--from: "+err.Error())
	}
	if payload.To, err = sessionRefs(m.Values("to")); err != nil {
		return invalidInput(m, "--to: "+err.Error())
	}
	if payload.With, err = sessionRefs(m.Values("with")); err != nil {
		return invalidInput(m, "--with: "+err.Error())
	}
	ran, ok := withRequested(caller, func(client *api.Client, _ api.PingResult, requestID string) ([]byte, error) {
		payload.RequestId = optional(requestID)
		return client.WithoutTimeout().Answer("POST", api.EndpointSessionRun.Path, nil, payload)
	})
	if !ok {
		return 1
	}
	if _, err := printAnswer(ran); err != nil {
		return exitWith(err)
	}
	return 0
}

func readAttachments(cwd string, files []string) ([]api.SessionRunInputFilesItem, error) {
	out := make([]api.SessionRunInputFilesItem, 0, len(files))
	for _, file := range files {
		resolved := resolveLexicalPath(cwd, file)
		info, err := os.Stat(resolved)
		if err != nil {
			return nil, errors.New("FileReadFailed: cannot read --file " + file + ": " + sock.OSErrorText(err))
		}
		if !info.Mode().IsRegular() {
			return nil, errors.New("InvalidInput: --file " + file + " is not a regular file")
		}
		if info.Size() > fileCap {
			return nil, errors.New("InvalidInput: --file " + file + " is larger than 10 MiB")
		}
		data, err := os.ReadFile(resolved)
		if err != nil {
			return nil, errors.New("FileReadFailed: cannot read --file " + file + ": " + sock.OSErrorText(err))
		}
		out = append(out, api.SessionRunInputFilesItem{Name: sock.LossyUTF8([]byte(filepath.Base(resolved))), Content: base64.StdEncoding.EncodeToString(data)})
	}
	return out, nil
}

func runEnv(raws []string) map[string]string {
	if len(raws) == 0 {
		return nil
	}
	env := map[string]string{}
	for _, raw := range raws {
		key, value, _ := strings.Cut(raw, "=")
		env[key] = value
	}
	return env
}

func buildRunRequest(m *Matches, prompt string, files []api.SessionRunInputFilesItem, callerEnv map[string]string) api.SessionRunInput {
	request := api.SessionRunInput{
		Title:             m.Optional("title"),
		Prompt:            prompt,
		Provider:          m.Optional("provider"),
		Model:             m.Optional("model"),
		Env:               runEnv(m.Values("envs")),
		Harness:           m.Optional("harness"),
		Agent:             m.Optional("agent"),
		CallerEnv:         callerEnv,
		WorktreeBase:      m.Optional("worktree_base"),
		RuntimeSessionId:  m.Optional("runtime_session"),
		WorktreeSessionId: m.Optional("worktree"),
		SplitSessionId:    m.Optional("split"),
		Runtime:           m.Optional("runtime"),
		EnvironmentID:     m.Optional("environmentId"),
		ProjectId:         m.Optional("project"),
		IssueId:           m.Optional("issue"),
	}
	if len(files) > 0 {
		request.Files = files
	}
	return request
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
