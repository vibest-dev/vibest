package cli

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

func defaultCommand() *Command {
	return &Command{
		Name:      "vibest",
		About:     "In a project directory, start a new root session in this terminal and print its id. --continue reopens the root session you last opened; --resume <id> reopens that session. Text after -- is the new session's first prompt, or a message to the reopened one",
		AfterHelp: "PATHS\n  Home      ~/.vibest (override with VIBEST_HOME)\n  Config    ~/.vibest/vibest.json\n  Worktrees ~/.vibest/worktrees (set worktree.directory in vibest.json)\n  Logs      ~/.vibest/vibestd.log\n\nFOR AI AGENTS\n  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.\n  Otherwise read a skill instead of guessing flags:\n  vibest skill ls                    List built-in skills\n  vibest skill get core              Core workflow guide (routes to delegate, pipeline, deep-research, brainstorm, bug-hunt, swarm, mcp, automation, attention, a2ui)\n  vibest skill get <name>            Load a skill",
		Args: []*Arg{
			{ID: "resume", Long: "resume", Help: "Reopen this session (an id or unique prefix from vibest ls --stopped) in this terminal instead of starting a new one", ValueName: "id", Conflicts: []string{"continue"}},
			{ID: "continue", Long: "continue", Help: "Reopen the root session of this project you last opened in a terminal, instead of starting a new one", Action: SetTrue},
			{ID: "harness", Long: "harness", Help: "The harness for the session. Leave it out to keep a reopened session's harness; another one goes on with the session from its task, messages and replies so far. A new session uses defaultVibestHarness. When nothing names one, an interactive terminal takes the only usable harness or asks, and saves it; without a terminal the start fails", ValueName: "harness"},
			{ID: "provider", Long: "provider", Help: "The provider for --model. Used only when you pass it; leaving it out does not keep the previous one", ValueName: "provider"},
			{ID: "model", Long: "model", Help: "The model for the session. Used only when you pass it; leaving it out does not keep the previous model", ValueName: "model"},
			{ID: "agent", Long: "agent", Help: "The agent definition a new session runs as (see vibest agent ls). Leave it out to use defaultVibestAgent. While that is not set, an interactive terminal asks each time, with coordinator preselected; without a terminal the session runs as coordinator. A reopened session keeps the agent it started with", ValueName: "agent"},
			{ID: "runtime_session", Long: "runtime-session", Help: "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal", ValueName: "runtime-session"},
			{ID: "detach", Long: "detach", Short: 'd', Help: "Open the session in a new background pane without attaching to it", Action: SetTrue},
			{ID: "runtime", Long: "runtime", Help: "Override the detected terminal runtime. If none is available, an interactive start offers to install herdr-core and shows the installer's output only on failure. Without a terminal, pass a runtime if none is detected or saved", ValueName: "runtime"},
			{ID: "prompt", Help: "The first prompt of the new session, which starts working on it right away; with --continue or --resume, a message to the reopened session. Literal text, or - for stdin", ValueName: "prompt", Last: true},
		},
		Run:    defaultEntry,
		Prints: "the session's id: it opens or reopens a root session's harness in a terminal pane, or, with --help, this text",
	}
}

var agentPrompt = guidance("Forbidden", "bare vibest takes a prompt only from the user", "An agent starts work with vibest run and messages a session with vibest send.", "caller")

const noHarnessChosen = "no harness was chosen"

type entryArgs struct {
	Resume   *string
	Continue bool
	Harness  *string
	Provider *string
	Model    *string
	Agent    *string
	Session  *string
	Detach   bool
	Runtime  *string
	Prompt   *string
}

type entryOutcome struct {
	Exec  bool
	File  string
	Args  []string
	Env   map[string]string
	Chdir string
}

type entryContext struct {
	Here                 string
	CallerEnv            map[string]string
	Env                  HostEnv
	SuppressUpdateNotice bool
	Pid                  uint32
}

func defaultEntry(m *Matches) int {
	cmd := entryArgs{
		Resume:   m.Optional("resume"),
		Continue: m.Flag("continue"),
		Harness:  m.Optional("harness"),
		Provider: m.Optional("provider"),
		Model:    m.Optional("model"),
		Agent:    m.Optional("agent"),
		Session:  m.Optional("runtime_session"),
		Detach:   m.Flag("detach"),
		Runtime:  m.Optional("runtime"),
	}
	if given, ok := m.Value("prompt"); ok {
		if _, agent := sock.AgentSessionFromEnv(); agent {
			return exitText(agentPrompt)
		}
		prompt, err := readTextInput(given, "prompt")
		if err != nil {
			return exitWith(err)
		}
		cmd.Prompt = &prompt
	}
	var outcome entryOutcome
	err := runUserServer(func(client *api.Client, ping api.PingResult, cwd string) error {
		here, err := filepath.EvalSymlinks(cwd)
		if err != nil {
			here = cwd
		}
		_, inSession := sock.NonEmptyEnv("VIBEST_SESSION_ID")
		ctx := entryContext{
			Here:                 here,
			CallerEnv:            callerEnvFrom(os.Environ()),
			Env:                  currentHostEnv(),
			SuppressUpdateNotice: inSession,
			Pid:                  uint32(os.Getpid()),
		}
		outcome, err = runDefaultWith(client, ping, cmd, TerminalUI{}, ctx)
		return err
	})
	if err != nil {
		return exitWith(err)
	}
	if !outcome.Exec {
		return 0
	}
	return execReplace(outcome)
}

func callerEnvFrom(entries []string) map[string]string {
	env := map[string]string{}
	for _, entry := range entries {
		split := strings.IndexByte(entry, '=')
		if split == 0 {
			split = strings.IndexByte(entry[1:], '=') + 1
		}
		if split <= 0 {
			continue
		}
		key, value := entry[:split], entry[split+1:]
		if utf8.ValidString(key) && utf8.ValidString(value) && recognisedCallerEnv(key) {
			env[key] = value
		}
	}
	return env
}

func recognisedCallerEnv(key string) bool {
	return slices.Contains(sock.CallerEnvKeys, key)
}

func resolveRunning(running *api.EntryAttachedRunning, harness *string, ui Ui) (*string, error) {
	if running == nil {
		return nil, nil
	}
	whereRunning := "session " + running.SessionId + " (" + running.Harness + ") runs in " + running.Location
	if !ui.IsInteractive() {
		return nil, errors.New(launchFailed("not starting: " + whereRunning + ". Exit it there first, or run vibest --resume " + running.SessionId + " on an interactive terminal to move it here"))
	}
	choices := []string{"Move it to this terminal", "Cancel"}
	prompt := "This conversation (" + running.SessionId + ", " + running.Harness + ") is open in " + running.Location + "."
	if harness != nil && *harness != running.Harness {
		prompt += " " + *harness + " continues it with this session's task, messages and replies so far."
	}
	if picked, ok := ui.AskChoice(prompt, choices); ok && picked == 0 {
		return new(running.SessionId), nil
	}
	return nil, errors.New(launchFailed("not starting: " + whereRunning))
}

func sendAttach(client *api.Client, cmd entryArgs, callerEnv map[string]string, runtime *string) (api.SessionAttachResponse, error) {
	request := api.EntryAttachInput{CallerEnv: callerEnv, Runtime: runtime, Agent: cmd.Agent, SessionId: cmd.Resume, HarnessSession: new(cmd.harnessSession())}
	if cmd.Detach {
		request.Detach = new(true)
	}
	var response api.SessionAttachResponse
	err := client.PostJSON(api.EndpointSessionAttach.Path, request, &response)
	return response, err
}

func isNoRuntimeDetected(err error) (string, bool) {
	apiErr, ok := asAPIError(err)
	if !ok || apiErr.Kind != api.ErrTagged || apiErr.Tagged.Tag != "NoRuntime" {
		return "", false
	}
	return apiErr.Tagged.Message, true
}

func isNoHarnessChosen(err error) bool {
	apiErr, ok := asAPIError(err)
	return ok && apiErr.Kind == api.ErrTagged && apiErr.Tagged.Tag == "SessionLaunchFailed" && strings.HasPrefix(apiErr.Tagged.Message, noHarnessChosen)
}

func (cmd entryArgs) harnessSession() api.EntryHarnessSession {
	if cmd.Resume != nil || cmd.Continue {
		return api.EntryHarnessSessionContinue
	}
	return api.EntryHarnessSessionNew
}

func checkReopen(cmd entryArgs) error {
	if cmd.Resume != nil && strings.TrimSpace(*cmd.Resume) == "" {
		return errors.New(launchFailed("--resume needs a session id: run vibest --resume <id> with an id or unique prefix from vibest ls --stopped"))
	}
	return nil
}

func runDefaultWith(client *api.Client, ping api.PingResult, cmd entryArgs, ui Ui, ctx entryContext) (entryOutcome, error) {
	if err := checkReopen(cmd); err != nil {
		return entryOutcome{}, err
	}
	latest := ""
	if ping.Update != nil && ping.Update.Latest != nil {
		latest = *ping.Update.Latest
	}
	if notice, ok := update.UpdateNoticeMessage(Version, latest, ctx.SuppressUpdateNotice); ok {
		ui.WriteStderr(notice)
	}
	var opened api.ProjectAddResponse
	if err := client.PostJSON(api.EndpointProjectAdd.Path, api.ProjectAddRequest{Directory: ctx.Here}, &opened); err != nil {
		return entryOutcome{}, err
	}
	headers := api.UserHeaders(&opened.ProjectId)
	headers.Directory = &ctx.Here
	client = client.WithHeaders(headers)
	placed, err := sendAttach(client, cmd, ctx.CallerEnv, cmd.Runtime)
	if err != nil {
		message, detected := isNoRuntimeDetected(err)
		if cmd.Runtime != nil || !detected {
			return entryOutcome{}, err
		}
		if ui.IsInteractive() {
			if err := refuseWithoutHarness(client, cmd, ctx.Env.Home); err != nil {
				return entryOutcome{}, err
			}
		}
		chosen, err := chooseRuntime(client, ui, ctx.Env)
		if err != nil {
			return entryOutcome{}, err
		}
		if chosen == "" {
			return entryOutcome{}, errors.New(launchFailed(message + "; or save one with vibest config set defaultVibestRuntime <runtime>"))
		}
		if placed, err = sendAttach(client, cmd, ctx.CallerEnv, &chosen); err != nil {
			return entryOutcome{}, err
		}
	}
	if terminal := placed.Place.Terminal; terminal != nil {
		if cmd.Session != nil {
			return entryOutcome{}, errors.New(launchFailed("--runtime-session " + *cmd.Session + " names a runtime's session; inside this " + terminal.Runtime + " terminal its own session is used. Run vibest outside it, or drop --runtime-session"))
		}
		if !ui.IsInteractive() {
			return entryOutcome{}, errors.New(launchFailed("taking over this " + terminal.Runtime + " terminal requires an interactive TTY; pass --detach to open the session in a new background pane"))
		}
	}
	harnessSession := cmd.harnessSession()
	sessionID := cmd.Resume
	moved, err := resolveRunning(placed.Running, cmd.Harness, ui)
	if err != nil {
		return entryOutcome{}, err
	}
	if moved != nil {
		harnessSession, sessionID = api.EntryHarnessSessionMove, moved
	}
	_, hasDefaultAgent := setting(savedDefaults(ctx.Env.Home).DefaultVibestAgent)
	if cmd.Agent == nil && !hasDefaultAgent && harnessSession == api.EntryHarnessSessionNew && ui.IsInteractive() {
		if err := refuseWithoutHarness(client, cmd, ctx.Env.Home); err != nil {
			return entryOutcome{}, err
		}
		picked, err := chooseAgent(client, ui, "Agent for this session:")
		if err != nil {
			return entryOutcome{}, err
		}
		cmd.Agent = optional(picked.AgentId)
	}
	start := func(harness *string) (entryOutcome, error) {
		if launch := placed.Place.Launch; launch != nil {
			return launchEntry(client, cmd, ui, ctx, launch.Runtime, harness, harnessSession, sessionID)
		}
		return claimEntry(client, cmd, ui, ctx, placed, harness, harnessSession, sessionID)
	}
	outcome, err := start(cmd.Harness)
	if harnessSession == api.EntryHarnessSessionNew {
		err = withInstallCommand(client, err)
	}
	if !isNoHarnessChosen(err) || !ui.IsInteractive() {
		return outcome, err
	}
	picked, err := chooseHarness(client, ui, ctx.Env.Home)
	if err != nil {
		return entryOutcome{}, err
	}
	return start(&picked)
}

func launchEntry(client *api.Client, cmd entryArgs, ui Ui, ctx entryContext, runtime string, harness *string, harnessSession api.EntryHarnessSession, sessionID *string) (entryOutcome, error) {
	request := api.EntryLaunchInput{
		SessionId:        sessionID,
		HarnessSession:   new(harnessSession),
		Harness:          harness,
		Provider:         cmd.Provider,
		Model:            cmd.Model,
		Agent:            cmd.Agent,
		Focus:            new(!cmd.Detach),
		CallerEnv:        ctx.CallerEnv,
		RuntimeSessionId: cmd.Session,
		Runtime:          new(runtime),
		Prompt:           cmd.Prompt,
	}
	var opened api.SessionLaunchResponse
	if err := client.PostJSON(api.EndpointSessionLaunch.Path, request, &opened); err != nil {
		return entryOutcome{}, err
	}
	if opened.RoutingSummary != nil {
		ui.WriteStderr("session: " + *opened.RoutingSummary)
	}
	attaching := !cmd.Detach && len(opened.Attach) > 0
	line := "session " + opened.SessionId + " is starting in " + opened.Location
	if attaching && opened.Runtime == hcRuntime && hcDefaultDetachKey(ctx.Env.ConfigDir) {
		line += `; Ctrl+\ leaves it running`
	}
	ui.WriteStdout(line)
	if !attaching {
		return entryOutcome{}, nil
	}
	resolved := attachCommand(opened.Attach, findHCIn(ctx.Env.PathEnv, ctx.Env.BinDir))
	return entryOutcome{Exec: true, File: resolved[0], Args: resolved[1:], Env: map[string]string{}}, nil
}

func claimEntry(client *api.Client, cmd entryArgs, ui Ui, ctx entryContext, placed api.SessionAttachResponse, harness *string, harnessSession api.EntryHarnessSession, sessionID *string) (entryOutcome, error) {
	terminal := placed.Place.Terminal
	request := api.EntryClaimInput{
		SessionId:      sessionID,
		Harness:        harness,
		Agent:          cmd.Agent,
		HarnessSession: new(harnessSession),
		Terminal:       terminal.Terminal,
		Runtime:        new(terminal.Runtime),
		Provider:       cmd.Provider,
		Model:          cmd.Model,
		Pid:            new(api.Float(ctx.Pid)),
		Prompt:         cmd.Prompt,
	}
	var started api.SessionClaimResponse
	if err := client.PostJSON(api.EndpointSessionClaim.Path, request, &started); err != nil {
		return entryOutcome{}, err
	}
	if started.RoutingSummary != nil {
		ui.WriteStderr("session: " + *started.RoutingSummary)
	}
	ui.WriteStdout("session " + started.SessionId)
	chdir := ""
	if filepath.Clean(ctx.Here) != filepath.Clean(started.Directory) {
		chdir = started.Directory
	}
	return entryOutcome{Exec: true, File: started.Command.File, Args: started.Command.Args, Env: started.Command.Env, Chdir: chdir}, nil
}

func entryExecEnv(extra map[string]string) []string {
	var env []string
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if _, replaced := extra[key]; !replaced {
			env = append(env, entry)
		}
	}
	for key, value := range extra {
		env = append(env, key+"="+value)
	}
	return env
}

func entryEnvValue(env []string, name string) (string, bool) {
	for i := len(env) - 1; i >= 0; i-- {
		if value, ok := strings.CutPrefix(env[i], name+"="); ok {
			return value, true
		}
	}
	return "", false
}

func execEntryProgram(file string, args, env []string) error {
	argv := append([]string{file}, args...)
	if strings.Contains(file, "/") {
		return syscall.Exec(file, argv, env)
	}
	search, ok := entryEnvValue(env, "PATH")
	if !ok {
		search = "/usr/bin:/bin"
	}
	var failure error = syscall.ENOENT
	for _, dir := range strings.Split(search, ":") {
		if dir == "" {
			dir = "."
		}
		err := syscall.Exec(pathJoin(dir, file), argv, env)
		switch err {
		case syscall.EACCES:
			failure = err
		case syscall.ENOENT, syscall.ENOTDIR:
		default:
			return err
		}
	}
	return failure
}

func execReplace(outcome entryOutcome) int {
	if outcome.Chdir != "" {
		if err := os.Chdir(outcome.Chdir); err != nil {
			return exitText(launchFailed("failed to chdir to " + outcome.Chdir + ": " + sock.OSErrorText(err)))
		}
	}
	err := execEntryProgram(outcome.File, outcome.Args, entryExecEnv(outcome.Env))
	return exitText(launchFailed("failed to exec " + outcome.File + ": " + sock.OSErrorText(err)))
}
