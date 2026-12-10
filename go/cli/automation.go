package cli

import (
	"errors"
	"path/filepath"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

type automationCreateOptions struct {
	name, sessionID                                string
	at, every, cron, eventServer, event, eventArgs *string
	timeZone, expires, prompt, code, args          *string
	toSession, toAgent                             *string
}

type codeFile struct {
	content string
	err     error
}

func automationInvalid(message string) int {
	WriteStderrLine("InvalidAutomation: " + message)
	return 1
}

func automationTarget(toSession, toAgent *string) (*api.AutomationTarget, error) {
	switch {
	case toSession != nil && toAgent != nil:
		return nil, errors.New("Specify at most one of --to-session or --to-agent")
	case toSession != nil:
		return &api.AutomationTarget{AutomationTargetSession: &api.AutomationTargetSession{SessionId: *toSession}}, nil
	case toAgent != nil:
		return &api.AutomationTarget{AutomationTargetAgent: &api.AutomationTargetAgent{Agent: *toAgent}}, nil
	}
	return nil, nil
}

func readCodeFile(path, folder string) *codeFile {
	resolved, ok := resolveFromCwd(path)
	if !ok {
		resolved = path
	}
	real, err := filepath.EvalSymlinks(resolved)
	if err != nil {
		return &codeFile{err: errors.New("Failed to read " + path + ": " + err.Error())}
	}
	base, err := filepath.EvalSymlinks(folder)
	if err != nil {
		base = filepath.Clean(folder)
	}
	if rel, err := filepath.Rel(base, real); err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return &codeFile{err: errors.New(guidance("InvalidAutomation", path+" is outside "+folder+", the folder an automation script must be in", "Put the script in "+folder+" (create the folder if it does not exist) and pass that path to --code.", "caller"))}
	}
	content, err := readSourceFile(real)
	if err != nil {
		return &codeFile{err: errors.New("Failed to read " + path + ": " + err.Error())}
	}
	return &codeFile{content: content}
}

func scriptFolder(client *api.Client, sessionID, projectID string) (string, error) {
	projects := filepath.Join(sock.VibestHome(), "projects")
	if sessionID == "" {
		if projectID == "" {
			return "", errors.New(guidance("InvalidAutomation", "no project was found for this directory, so there is no project folder to read the script from", "Run the command from inside the project's repository.", "caller"))
		}
		return filepath.Join(projects, projectID), nil
	}
	var session struct {
		ProjectId string `json:"projectId"`
	}
	if err := client.GetJSON("/api/session/"+sock.EncodeURIComponent(sessionID), &session); err != nil {
		return "", err
	}
	return filepath.Join(projects, session.ProjectId, "sessions", sessionID), nil
}

func scriptIn(client *api.Client, sessionID, projectID, path string) *codeFile {
	folder, err := scriptFolder(client, sessionID, projectID)
	if err != nil {
		return &codeFile{err: err}
	}
	return readCodeFile(path, folder)
}

var placeholderScript = &codeFile{content: "return null"}

func countSet(flags ...bool) int {
	count := 0
	for _, set := range flags {
		if set {
			count++
		}
	}
	return count
}

func automationTrigger(opts automationCreateOptions) (api.AutomationTrigger, error) {
	switch {
	case opts.at != nil:
		return api.AutomationTrigger{At: &api.AutomationTriggerAtVariant{At: *opts.at, Tz: opts.timeZone}}, nil
	case opts.every != nil:
		return api.AutomationTrigger{Every: &api.AutomationTriggerEveryVariant{Every: *opts.every, Tz: opts.timeZone}}, nil
	case opts.cron != nil:
		return api.AutomationTrigger{Cron: &api.AutomationTriggerCronVariant{Cron: *opts.cron, Tz: opts.timeZone}}, nil
	case opts.eventServer == nil || opts.event == nil:
		return api.AutomationTrigger{}, errors.New("Event trigger requires both --event-server and --event")
	}
	event := &api.AutomationTriggerEventVariant{Server: *opts.eventServer, Event: *opts.event}
	if opts.eventArgs != nil {
		if _, ok := parseJSONValue(*opts.eventArgs); !ok {
			return api.AutomationTrigger{}, errors.New("Invalid --event-args JSON value")
		}
		args, ok := parseJSONObject(*opts.eventArgs)
		if !ok {
			return api.AutomationTrigger{}, errors.New("--event-args must be a JSON object")
		}
		event.Args = args
	}
	return api.AutomationTrigger{Event: event}, nil
}

func buildCreateInput(opts automationCreateOptions, file *codeFile) (api.AutomationCreateInput, error) {
	var input api.AutomationCreateInput
	if countSet(opts.at != nil, opts.every != nil, opts.cron != nil, opts.eventServer != nil || opts.event != nil) != 1 {
		return input, errors.New("Specify exactly one trigger: --at, --every, --cron, or --event-server + --event")
	}
	trigger, err := automationTrigger(opts)
	if err != nil {
		return input, err
	}
	target, err := automationTarget(opts.toSession, opts.toAgent)
	if err != nil {
		return input, err
	}
	var code *string
	if file != nil {
		if file.err != nil {
			return input, file.err
		}
		code = &file.content
	}
	if (opts.prompt != nil) == (code != nil) {
		return input, errors.New("Specify exactly one action: --prompt or --code")
	}
	action := api.AutomationAction{}
	if opts.prompt != nil {
		action.Prompt = &api.AutomationActionPromptVariant{Prompt: *opts.prompt, To: target}
	} else {
		action.Code = &api.AutomationActionCodeVariant{Code: *code, To: target}
		if opts.args != nil {
			args, ok := parseJSONValue(*opts.args)
			if !ok {
				return input, errors.New("Invalid --args JSON value")
			}
			action.Code.Args = args
		}
	}
	return api.AutomationCreateInput{Name: opts.name, Trigger: trigger, Action: action, SessionId: optional(opts.sessionID), Expires: opts.expires}, nil
}

func passesCreateWireSchema(payload api.AutomationCreateInput) bool {
	if payload.Name == "" || payload.SessionId != nil && !strings.HasPrefix(*payload.SessionId, "ses_") {
		return false
	}
	if event := payload.Trigger.Event; event != nil && (event.Server == "" || event.Event == "") {
		return false
	}
	var target *api.AutomationTarget
	if prompt := payload.Action.Prompt; prompt != nil {
		if prompt.Prompt == "" {
			return false
		}
		target = prompt.To
	} else {
		if payload.Action.Code.Code == "" {
			return false
		}
		target = payload.Action.Code.To
	}
	switch {
	case target == nil:
		return true
	case target.AutomationTargetSession != nil:
		return strings.HasPrefix(target.AutomationTargetSession.SessionId, "ses_")
	}
	return target.AutomationTargetAgent.Agent != ""
}

func automationCreate(m *Matches) int {
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	name, _ := m.Value("name")
	sessionID, _ := sock.AgentSessionFromEnv()
	opts := automationCreateOptions{
		name: name, sessionID: sessionID,
		at: m.Optional("at"), every: m.Optional("every"), cron: m.Optional("cron"),
		eventServer: m.Optional("event_server"), event: m.Optional("event"), eventArgs: m.Optional("event_args"),
		timeZone: m.Optional("time_zone"), expires: m.Optional("expires"), prompt: m.Optional("prompt"),
		code: m.Optional("code"), args: m.Optional("args"), toSession: m.Optional("to_session"), toAgent: m.Optional("to_agent"),
	}
	var file *codeFile
	if opts.code != nil {
		file = placeholderScript
	}
	payload, err := buildCreateInput(opts, file)
	if err != nil {
		return automationInvalid(err.Error())
	}
	if !passesCreateWireSchema(payload) {
		return automationInvalid("Invalid automation configuration")
	}
	if !caller.locateProject() {
		return 1
	}
	return runVibestWithHeaders(caller.apiHeaders(), !caller.isSession(), func(client *api.Client, _ api.PingResult) (int, error) {
		if opts.code != nil {
			script := scriptIn(client, caller.SessionID, caller.ProjectID, *opts.code)
			if script.err != nil {
				WriteStderrLine(script.err.Error())
				return 1, nil
			}
			if payload, err = buildCreateInput(opts, script); err != nil {
				return automationInvalid(err.Error()), nil
			}
		}
		var value any
		if err := client.PostJSON(api.EndpointAutomationCreate.Path, payload, &value); err != nil {
			return 1, err
		}
		return writeTransformedJSON(value, expectObject)
	})
}

type automationUpdateOptions struct {
	at, every, cron, timeZone, prompt, code, toSession, toAgent *string
}

func scheduleTrigger(opts automationUpdateOptions) (*api.AutomationScheduleTrigger, error) {
	switch countSet(opts.at != nil, opts.every != nil, opts.cron != nil) {
	case 0:
		if opts.timeZone != nil {
			return nil, errors.New("--time-zone goes with a new trigger: --at, --every or --cron")
		}
		return nil, nil
	case 1:
	default:
		return nil, errors.New("Specify at most one trigger: --at, --every or --cron")
	}
	switch {
	case opts.at != nil:
		return &api.AutomationScheduleTrigger{At: &api.AutomationScheduleTriggerAt{At: *opts.at, Tz: opts.timeZone}}, nil
	case opts.every != nil:
		return &api.AutomationScheduleTrigger{Every: &api.AutomationScheduleTriggerEvery{Every: *opts.every, Tz: opts.timeZone}}, nil
	}
	return &api.AutomationScheduleTrigger{Cron: &api.AutomationScheduleTriggerCron{Cron: *opts.cron, Tz: opts.timeZone}}, nil
}

func buildUpdateInput(opts automationUpdateOptions, file *codeFile) (api.AutomationUpdateInput, error) {
	var input api.AutomationUpdateInput
	var code *string
	if file != nil {
		if file.err != nil {
			return input, file.err
		}
		code = &file.content
	}
	if code != nil && opts.prompt != nil {
		return input, errors.New("Specify at most one of --prompt or --code")
	}
	trigger, err := scheduleTrigger(opts)
	if err != nil {
		return input, err
	}
	target, err := automationTarget(opts.toSession, opts.toAgent)
	if err != nil {
		return input, err
	}
	input = api.AutomationUpdateInput{Trigger: trigger, Code: code, Prompt: opts.prompt, To: target}
	if trigger == nil && code == nil && opts.prompt == nil && target == nil {
		return input, errors.New("Nothing to change: give --at, --every, --cron, --prompt, --code, --to-session or --to-agent")
	}
	return input, nil
}

func automationUpdate(m *Matches) int {
	opts := automationUpdateOptions{
		at: m.Optional("at"), every: m.Optional("every"), cron: m.Optional("cron"), timeZone: m.Optional("time_zone"),
		prompt: m.Optional("prompt"), code: m.Optional("code"), toSession: m.Optional("to_session"), toAgent: m.Optional("to_agent"),
	}
	var file *codeFile
	if opts.code != nil {
		file = placeholderScript
	}
	payload, err := buildUpdateInput(opts, file)
	if err != nil {
		return automationInvalid(err.Error())
	}
	id, _ := m.Value("id")
	route := "/api/automation/" + sock.EncodeURIComponent(id)
	sessionID, _ := sock.AgentSessionFromEnv()
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		if opts.code != nil {
			projectID := ""
			if sessionID == "" {
				var automation struct {
					ProjectId string `json:"projectId"`
				}
				if err := client.GetJSON(route, &automation); err != nil {
					return 1, err
				}
				projectID = automation.ProjectId
			}
			script := scriptIn(client, sessionID, projectID, *opts.code)
			if script.err != nil {
				WriteStderrLine(script.err.Error())
				return 1, nil
			}
			if payload, err = buildUpdateInput(opts, script); err != nil {
				return automationInvalid(err.Error()), nil
			}
		}
		var value any
		if err := client.PatchJSON(route, payload, &value); err != nil {
			return 1, err
		}
		return writeTransformedJSON(value, expectObject)
	})
}
