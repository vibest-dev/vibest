package cli

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const noRuntimeDetected = "no runtime was detected in this environment"

func defaultCommand() *Command {
	return &Command{
		Name:      "vibest",
		About:     "In a project directory, open its entry session in this terminal. --new starts a new conversation",
		AfterHelp: "PATHS\n  Home      ~/.vibest (override with VIBEST_HOME)\n  Config    ~/.vibest/vibest.json\n  Logs      ~/.vibest/vibestd.log\n\nFOR AI AGENTS\n  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.\n  Otherwise read a skill instead of guessing flags:\n  vibest skill ls                    List built-in skills\n  vibest skill get core              Core workflow guide (routes to delegate, pipeline, mcp)\n  vibest skill get <name>            Load a skill",
		Args: []*Arg{
			{ID: "fresh", Long: "new", Help: "Start a new conversation instead of reopening the current one", Action: SetTrue},
			{ID: "harness", Long: "harness", Help: "The harness for the entry session. Leave it out to keep the current one. On a project's first start, leave it out to use Claude when Claude can start", ValueName: "HARNESS"},
			{ID: "provider", Long: "provider", Help: "The provider for --model. Used only when you pass it; leaving it out does not keep the previous one", ValueName: "PROVIDER"},
			{ID: "model", Long: "model", Help: "The model for the entry session. Used only when you pass it. Leaving it out, including with --new, does not keep the previous model", ValueName: "MODEL"},
			{ID: "agent", Long: "agent", Help: "The agent definition a new entry conversation runs as (see vibest agent ls). Leave it out for the default. A conversation keeps the agent it started with: naming another needs --new", ValueName: "AGENT"},
			{ID: "session", Long: "session", Help: "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal", ValueName: "SESSION"},
			{ID: "detach", Long: "detach", Short: 'd', Help: "Open the entry session in a new background pane without attaching to it", Action: SetTrue},
			{ID: "runtime", Long: "runtime", Help: "The terminal runtime the entry session runs in. Overrides what this terminal's environment detects; required when none is detected", ValueName: "RUNTIME"},
		},
		Run: defaultEntry,
	}
}

type entryArgs struct {
	Fresh    bool
	Harness  *string
	Provider *string
	Model    *string
	Agent    *string
	Session  *string
	Detach   bool
	Runtime  *string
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
	Env                  OnboardEnv
	SuppressUpdateNotice bool
	Pid                  uint32
}

type runningAction struct {
	Move      bool
	SessionID string
}

func defaultEntry(m *Matches) int {
	cmd := entryArgs{
		Fresh:    m.Flag("fresh"),
		Harness:  m.Optional("harness"),
		Provider: m.Optional("provider"),
		Model:    m.Optional("model"),
		Agent:    m.Optional("agent"),
		Session:  m.Optional("session"),
		Detach:   m.Flag("detach"),
		Runtime:  m.Optional("runtime"),
	}
	var outcome entryOutcome
	err := runUserServer("", func(client *api.Client, ping api.PingResult, cwd string) error {
		here, err := filepath.EvalSymlinks(cwd)
		if err != nil {
			here = cwd
		}
		_, inSession := sock.NonEmptyEnv("VIBEST_SESSION_ID")
		_, noCheck := os.LookupEnv("VIBEST_NO_UPDATE_CHECK")
		ctx := entryContext{
			Here:                 here,
			CallerEnv:            callerEnvFrom(os.Environ()),
			Env:                  onboardEnvFromEnv(),
			SuppressUpdateNotice: inSession || noCheck,
			Pid:                  uint32(os.Getpid()),
		}
		outcome, err = runDefaultWith(client, ping, cmd, TerminalUI{}, ctx)
		return err
	})
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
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
	for _, name := range sock.CallerEnvKeys {
		if name == key {
			return true
		}
	}
	return false
}

func resolveRunning(running *api.SessionAttachResponseRunning, ui Ui) (*runningAction, error) {
	if running == nil {
		return nil, nil
	}
	whereRunning := "session " + running.SessionId + " (" + running.Harness + ") runs in " + running.Place
	if !ui.IsInteractive() {
		return nil, errors.New(launchFailed("not starting: " + whereRunning + ". Exit it there first, pass --new to start a parallel conversation, or run vibest on an interactive terminal to move it here"))
	}
	choices := []string{"Move it to this terminal", "Start a new parallel conversation", "Cancel"}
	prompt := "Session " + running.SessionId + " (" + running.Harness + ") runs in " + running.Place + "."
	switch picked, ok := ui.AskChoice(prompt, choices); {
	case ok && picked == 0:
		return &runningAction{Move: true, SessionID: running.SessionId}, nil
	case ok && picked == 1:
		return &runningAction{}, nil
	}
	return nil, errors.New(launchFailed("not starting: " + whereRunning))
}

func sendAttach(client *api.Client, cmd entryArgs, callerEnv map[string]string, runtime *string) (api.SessionAttachResponse, error) {
	request := api.SessionAttachRequest{CallerEnv: callerEnv, Runtime: runtime, Fresh: new(cmd.Fresh), Agent: cmd.Agent}
	if cmd.Detach {
		request.Detach = new(true)
	}
	if cmd.Agent != nil {
		request.AgentNamed = new(true)
	}
	var response api.SessionAttachResponse
	err := client.PostJSON(api.EndpointSessionAttach.Path, request, &response)
	return response, err
}

func isNoRuntimeDetected(err error) (string, bool) {
	apiErr, ok := asAPIError(err)
	if !ok || apiErr.Kind != api.ErrTagged || apiErr.Tagged.Tag != "LaunchFailed" || !strings.HasPrefix(apiErr.Tagged.Message, noRuntimeDetected) {
		return "", false
	}
	return apiErr.Tagged.Message, true
}

func optionalTrue(set bool) *bool {
	if set {
		return new(true)
	}
	return nil
}

func runDefaultWith(client *api.Client, ping api.PingResult, cmd entryArgs, ui Ui, ctx entryContext) (entryOutcome, error) {
	latest := ""
	if ping.Update != nil && ping.Update.Latest != nil {
		latest = *ping.Update.Latest
	}
	if notice, ok := update.UpdateNoticeMessage(Version, latest, ctx.SuppressUpdateNotice); ok {
		ui.WriteStderr(notice)
	}
	var opened api.ProjectOpenResponse
	if err := client.PostJSON(api.EndpointProjectOpen.Path, api.ProjectOpenRequest{Directory: ctx.Here}, &opened); err != nil {
		return entryOutcome{}, err
	}
	client = client.WithHeaders(api.UserHeaders(&opened.ProjectId))
	agentNamed := cmd.Agent != nil
	placed, err := sendAttach(client, cmd, ctx.CallerEnv, cmd.Runtime)
	onboarded := false
	if err != nil {
		message, detected := isNoRuntimeDetected(err)
		if cmd.Runtime != nil || !detected {
			return entryOutcome{}, err
		}
		chosen, err := chooseRuntime(client, ui, ctx.Env, true, false)
		if err != nil {
			return entryOutcome{}, err
		}
		if chosen == "" {
			return entryOutcome{}, errors.New(launchFailed(message + "; or run vibest onboard"))
		}
		if placed, err = sendAttach(client, cmd, ctx.CallerEnv, &chosen); err != nil {
			return entryOutcome{}, err
		}
		onboarded = true
	}
	if terminal := placed.Place.Terminal; terminal != nil {
		if cmd.Session != nil {
			return entryOutcome{}, errors.New(launchFailed("--session " + *cmd.Session + " names a runtime's session; inside this " + terminal.Runtime + " terminal its own session is used. Run vibest outside it, or drop --session"))
		}
		if !ui.IsInteractive() {
			return entryOutcome{}, errors.New(launchFailed("taking over this " + terminal.Runtime + " terminal requires an interactive TTY; pass --detach to start the entry session in a new background pane"))
		}
	}
	chosenHarness := cmd.Harness
	if cmd.Harness == nil && !agentNamed && onboarded {
		_, savedHarness := savedSettingIn(ctx.Env.Home, "defaultHarness")
		if !savedHarness && (cmd.Fresh || !placed.HasRoot) {
			picked, err := chooseHarness(client, ui, ctx.Env, false)
			if err != nil {
				return entryOutcome{}, err
			}
			chosenHarness = optional(picked)
		}
	}
	effectiveFresh, isMove := cmd.Fresh, false
	var moveSessionID *string
	if !cmd.Fresh {
		action, err := resolveRunning(placed.Running, ui)
		if err != nil {
			return entryOutcome{}, err
		}
		switch {
		case action != nil && action.Move:
			isMove, moveSessionID = true, new(action.SessionID)
		case action != nil:
			effectiveFresh = true
		}
	}
	if launch := placed.Place.Launch; launch != nil {
		return launchEntry(client, cmd, ui, ctx, placed, launch.Runtime, chosenHarness, effectiveFresh, isMove, moveSessionID)
	}
	return claimEntry(client, cmd, ui, ctx, placed, chosenHarness, effectiveFresh, isMove, moveSessionID)
}

func launchEntry(client *api.Client, cmd entryArgs, ui Ui, ctx entryContext, placed api.SessionAttachResponse, runtime string, harness *string, fresh, isMove bool, moveSessionID *string) (entryOutcome, error) {
	request := api.SessionLaunchRequest{
		SessionId:      moveSessionID,
		Fresh:          new(fresh),
		Move:           optionalTrue(isMove),
		Harness:        harness,
		Provider:       cmd.Provider,
		Model:          cmd.Model,
		Agent:          cmd.Agent,
		AgentNamed:     optionalTrue(cmd.Agent != nil),
		Focus:          new(!cmd.Detach),
		CallerEnv:      ctx.CallerEnv,
		RuntimeSession: cmd.Session,
		Runtime:        new(runtime),
	}
	var opened api.SessionLaunchResponse
	if err := client.PostJSON(api.EndpointSessionLaunch.Path, request, &opened); err != nil {
		return entryOutcome{}, err
	}
	if opened.Routing != nil {
		ui.WriteStderr("session: " + *opened.Routing)
	}
	ui.WriteStdout("session " + opened.SessionId + " is starting in " + opened.Place)
	if cmd.Detach || len(opened.Attach) == 0 {
		return entryOutcome{}, nil
	}
	resolved := attachCommand(opened.Attach, findHCIn(ctx.Env.PathEnv, ctx.Env.BinDir))
	return entryOutcome{Exec: true, File: resolved[0], Args: resolved[1:], Env: map[string]string{}}, nil
}

func claimEntry(client *api.Client, cmd entryArgs, ui Ui, ctx entryContext, placed api.SessionAttachResponse, harness *string, fresh, isMove bool, moveSessionID *string) (entryOutcome, error) {
	terminal := placed.Place.Terminal
	chdir := ""
	if filepath.Clean(ctx.Here) != filepath.Clean(placed.Directory) {
		chdir = placed.Directory
	}
	request := api.SessionClaimRequest{
		SessionId:  moveSessionID,
		Harness:    harness,
		Agent:      cmd.Agent,
		AgentNamed: optionalTrue(cmd.Agent != nil),
		Fresh:      fresh,
		Move:       optionalTrue(isMove),
		Terminal:   terminal.Terminal,
		Runtime:    new(terminal.Runtime),
		Provider:   cmd.Provider,
		Model:      cmd.Model,
		Pid:        new(api.Float(ctx.Pid)),
	}
	var started api.SessionClaimResponse
	if err := client.PostJSON(api.EndpointSessionClaim.Path, request, &started); err != nil {
		return entryOutcome{}, err
	}
	if started.Routing != nil {
		ui.WriteStderr("session: " + *started.Routing)
	}
	ui.WriteStderr(fmt.Sprintf("DBG claim ok pid=%d file=%s args=%v %d", os.Getpid(), started.Command.File, started.Command.Args, time.Now().UnixMilli()))
	return entryOutcome{Exec: true, File: started.Command.File, Args: started.Command.Args, Env: started.Command.Env, Chdir: chdir}, nil
}

func entryExecEnv(extra map[string]string) []string {
	var env []string
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if _, replaced := extra[key]; key != "VIBEST_EXECUTION" && !replaced {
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
			WriteStderrLine(launchFailed("failed to chdir to " + outcome.Chdir + ": " + sock.OSErrorText(err)))
			return 1
		}
	}
	err := execEntryProgram(outcome.File, outcome.Args, entryExecEnv(outcome.Env))
	WriteStderrLine(launchFailed("failed to exec " + outcome.File + ": " + sock.OSErrorText(err)))
	return 1
}
