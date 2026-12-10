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

const fileCap = 10 * 1024 * 1024

var noCallingSession = guidance("NoCallingSession", "vibest run is run by an agent in a session, and this caller is not one", "To start working, run `vibest` in a terminal.", "user")

func runRun(m *Matches) int {
	if _, ok := sock.AgentSessionFromEnv(); !ok {
		WriteStderrLine(noCallingSession)
		return 1
	}
	words := m.Values("words")
	prompt, ok := readTextInput(words[len(words)-1], "prompt")
	if !ok {
		return 1
	}
	cwd, err := syscall.Getwd()
	if err != nil {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	attachments, err := readAttachments(cwd, m.Values("files"))
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	ran, ok := withRequested(caller, func(client *api.Client, _ api.PingResult, requestID string) (api.SessionRunResponse, error) {
		return attemptRun(client, m, prompt, attachments, requestID, callerEnvFrom(os.Environ()))
	})
	if !ok {
		return 1
	}
	return writeSerializedJSON(runOutput(ran))
}

func readAttachments(cwd string, files []string) ([]api.SessionRunRequestFilesItem, error) {
	out := make([]api.SessionRunRequestFilesItem, 0, len(files))
	for _, file := range files {
		resolved := resolveLexicalPath(cwd, file)
		info, err := os.Stat(resolved)
		if err != nil {
			return nil, errors.New("FileInput: cannot read --file " + file + ": " + sock.OSErrorText(err))
		}
		if !info.Mode().IsRegular() {
			return nil, errors.New("FileInput: --file " + file + " is not a regular file")
		}
		if info.Size() > fileCap {
			return nil, errors.New("FileInput: --file " + file + " is larger than 10 MiB")
		}
		data, err := os.ReadFile(resolved)
		if err != nil {
			return nil, errors.New("FileInput: cannot read --file " + file + ": " + sock.OSErrorText(err))
		}
		out = append(out, api.SessionRunRequestFilesItem{Name: lossyString([]byte(filepath.Base(resolved))), Content: base64.StdEncoding.EncodeToString(data)})
	}
	return out, nil
}

func isSingleWord(text string) bool {
	return text != "" && !strings.ContainsFunc(text, isJSWhitespace)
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

func sessionRefs[T any](ids []string, item func(string) T) []T {
	var out []T
	for _, id := range ids {
		out = append(out, item(id))
	}
	return out
}

func buildRunRequest(m *Matches, prompt string, files []api.SessionRunRequestFilesItem, requestID string, callerEnv map[string]string) api.SessionRunRequest {
	request := api.SessionRunRequest{
		Title:             m.Optional("title"),
		Prompt:            prompt,
		Provider:          m.Optional("provider"),
		Model:             m.Optional("model"),
		Env:               runEnv(m.Values("envs")),
		Agent:             m.Optional("agent"),
		CallerEnv:         callerEnv,
		RuntimeSessionId:  m.Optional("session"),
		WorktreeSessionId: m.Optional("worktree"),
		SplitSessionId:    m.Optional("split"),
		Runtime:           m.Optional("runtime"),
		RequestId:         optional(requestID),
		Machine:           m.Optional("machine"),
		ProjectId:         m.Optional("project"),
		IssueId:           m.Optional("issue"),
		From: sessionRefs(m.Values("from"), func(id string) api.SessionRunRequestFromItem {
			return api.SessionRunRequestFromItem{SessionId: id}
		}),
		To: sessionRefs(m.Values("to"), func(id string) api.SessionRunRequestToItem {
			return api.SessionRunRequestToItem{SessionId: id}
		}),
		With: sessionRefs(m.Values("with"), func(id string) api.SessionRunRequestWithItem {
			return api.SessionRunRequestWithItem{SessionId: id}
		}),
	}
	if words := m.Values("words"); len(words) == 2 {
		request.Harness = &words[0]
	}
	if len(files) > 0 {
		request.Files = files
	}
	return request
}

func runOutput(ran api.SessionRunResponse) *sock.Object {
	out := sock.NewObject().Set("sessionId", ran.SessionId)
	if ran.Machine != nil {
		out.Set("machine", *ran.Machine)
	}
	var notes []any
	for _, note := range ran.Notes {
		notes = append(notes, note.Message)
	}
	if len(notes) > 0 {
		out.Set("notes", notes)
	}
	return out
}

func attemptRun(client *api.Client, m *Matches, prompt string, attachments []api.SessionRunRequestFilesItem, requestID string, callerEnv map[string]string) (api.SessionRunResponse, error) {
	var ran api.SessionRunResponse
	if len(m.Values("words")) < 2 && isSingleWord(prompt) {
		var choices api.HarnessListResponse
		if err := client.GetJSON(api.EndpointHarnessList.Path, &choices); err != nil {
			return ran, err
		}
		for _, choice := range choices.Data {
			if choice.HarnessId == prompt {
				return ran, validationError(guidance("EmptyInput", "the prompt is missing: "+prompt+" is a harness", "Give the prompt after it: `vibest run "+prompt+" -- <prompt>`; nothing was started.", "caller"))
			}
		}
	}
	payload := buildRunRequest(m, prompt, attachments, requestID, callerEnv)
	err := client.WithoutTimeout().PostJSON(api.EndpointSessionRun.Path, payload, &ran)
	return ran, err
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
