package cli

import (
	"errors"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

type automationCreateOptions struct {
	name, sessionID                                string
	at, every, cron, eventServer, event, eventArgs *string
	tz, expires, prompt, code, args                *string
	session, agent                                 *string
}

type codeFile struct {
	content string
	err     error
}

func automationInvalid(message string) int {
	WriteStderrLine("AutomationInvalidError: " + message)
	return 1
}

func automationTarget(session, agent *string) (*api.AutomationTarget, error) {
	switch {
	case session != nil && agent != nil:
		return nil, errors.New("Specify at most one of --to-session-id or --to-agent")
	case session != nil:
		return &api.AutomationTarget{AutomationTargetSession: &api.AutomationTargetSession{SessionId: *session}}, nil
	case agent != nil:
		return &api.AutomationTarget{AutomationTargetAgent: &api.AutomationTargetAgent{Agent: *agent}}, nil
	}
	return nil, nil
}

func readCodeFile(path string) *codeFile {
	resolved, ok := resolveFromCwd(path)
	if !ok {
		resolved = path
	}
	content, err := readSourceFile(resolved)
	if err != nil {
		return &codeFile{err: errors.New("Failed to read " + path + ": " + err.Error())}
	}
	return &codeFile{content: content}
}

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
		return api.AutomationTrigger{At: &api.AutomationTriggerAtVariant{At: *opts.at, Tz: opts.tz}}, nil
	case opts.every != nil:
		return api.AutomationTrigger{Every: &api.AutomationTriggerEveryVariant{Every: *opts.every, Tz: opts.tz}}, nil
	case opts.cron != nil:
		return api.AutomationTrigger{Cron: &api.AutomationTriggerCronVariant{Cron: *opts.cron, Tz: opts.tz}}, nil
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
	target, err := automationTarget(opts.session, opts.agent)
	if err != nil {
		return input, err
	}
	code := opts.code
	if file != nil {
		if file.err != nil {
			return input, file.err
		}
		code = &file.content
	}
	if (opts.prompt != nil) == (code != nil) {
		return input, errors.New("Specify exactly one action: --prompt or --code / --code-file")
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
		tz: m.Optional("tz"), expires: m.Optional("expires"), prompt: m.Optional("prompt"),
		code: m.Optional("code"), args: m.Optional("args"), session: m.Optional("to_session_id"), agent: m.Optional("to_agent"),
	}
	var file *codeFile
	if path, ok := m.Value("code_file"); ok {
		file = readCodeFile(path)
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
		var value any
		if err := client.PostJSON(api.EndpointAutomationCreate.Path, payload, &value); err != nil {
			return 1, err
		}
		return writeTransformedJSON(value, expectObject)
	})
}

type automationUpdateOptions struct {
	at, every, cron, tz, prompt, code, session, agent *string
}

func scheduleTrigger(opts automationUpdateOptions) (*api.AutomationScheduleTrigger, error) {
	switch countSet(opts.at != nil, opts.every != nil, opts.cron != nil) {
	case 0:
		if opts.tz != nil {
			return nil, errors.New("--tz goes with a new trigger: --at, --every or --cron")
		}
		return nil, nil
	case 1:
	default:
		return nil, errors.New("Specify at most one trigger: --at, --every or --cron")
	}
	switch {
	case opts.at != nil:
		return &api.AutomationScheduleTrigger{At: &api.AutomationScheduleTriggerAt{At: *opts.at, Tz: opts.tz}}, nil
	case opts.every != nil:
		return &api.AutomationScheduleTrigger{Every: &api.AutomationScheduleTriggerEvery{Every: *opts.every, Tz: opts.tz}}, nil
	}
	return &api.AutomationScheduleTrigger{Cron: &api.AutomationScheduleTriggerCron{Cron: *opts.cron, Tz: opts.tz}}, nil
}

func buildUpdateInput(opts automationUpdateOptions, file *codeFile) (api.AutomationUpdateInput, error) {
	var input api.AutomationUpdateInput
	code := opts.code
	if file != nil {
		if opts.code != nil {
			return input, errors.New("Specify at most one of --code or --code-file")
		}
		if file.err != nil {
			return input, file.err
		}
		code = &file.content
	}
	if code != nil && opts.prompt != nil {
		return input, errors.New("Specify at most one of --prompt or --code / --code-file")
	}
	trigger, err := scheduleTrigger(opts)
	if err != nil {
		return input, err
	}
	target, err := automationTarget(opts.session, opts.agent)
	if err != nil {
		return input, err
	}
	input = api.AutomationUpdateInput{Trigger: trigger, Code: code, Prompt: opts.prompt, To: target}
	if trigger == nil && code == nil && opts.prompt == nil && target == nil {
		return input, errors.New("Nothing to change: give --at, --every, --cron, --prompt, --code, --code-file, --to-session-id or --to-agent")
	}
	return input, nil
}

func automationUpdate(m *Matches) int {
	opts := automationUpdateOptions{
		at: m.Optional("at"), every: m.Optional("every"), cron: m.Optional("cron"), tz: m.Optional("tz"),
		prompt: m.Optional("prompt"), code: m.Optional("code"), session: m.Optional("to_session_id"), agent: m.Optional("to_agent"),
	}
	var file *codeFile
	if path, ok := m.Value("code_file"); ok {
		file = readCodeFile(path)
	}
	payload, err := buildUpdateInput(opts, file)
	if err != nil {
		return automationInvalid(err.Error())
	}
	id, _ := m.Value("automationId")
	route := "/api/automation/" + sock.EncodeURIComponent(id)
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var value any
		if err := client.PatchJSON(route, payload, &value); err != nil {
			return 1, err
		}
		return writeTransformedJSON(value, expectObject)
	})
}
