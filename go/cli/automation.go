package cli

import (
	"encoding/json"
	"errors"
	"fmt"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

type automationCreateOptions struct {
	name                                           string
	at, every, cron, eventServer, event, eventArgs *string
	timeZone, expires, prompt, codeFile, codeArgs  *string
	session, agent                                 *string
}

type targetUsageError struct{ message string }

func (e targetUsageError) Error() string { return e.message }

func automationInvalid(m *Matches, err error) int {
	var usage targetUsageError
	if errors.As(err, &usage) {
		return localUsage(m, "Error: "+usage.message)
	}
	return localUsage(m, "InvalidAutomation: "+err.Error())
}

func automationTarget(session, agent *string) (*api.AutomationTarget, error) {
	if agent != nil {
		if session == nil || *session == string(api.AutomationRunSessionSame) {
			mode := api.AutomationRunSessionSame
			return &api.AutomationTarget{Run: &api.AutomationTargetRunVariant{Agent: *agent, Session: &mode}}, nil
		}
		if *session == string(api.AutomationRunSessionNew) {
			mode := api.AutomationRunSessionNew
			return &api.AutomationTarget{Run: &api.AutomationTargetRunVariant{Agent: *agent, Session: &mode}}, nil
		}
		return nil, targetUsageError{fmt.Sprintf("--session %s names a session that exists: write it without --agent", *session)}
	}
	if session != nil {
		if *session == string(api.AutomationRunSessionSame) || *session == string(api.AutomationRunSessionNew) {
			return nil, targetUsageError{fmt.Sprintf("--session %s needs --agent: write --agent <agent> --session %s", *session, *session)}
		}
		return &api.AutomationTarget{Send: &api.AutomationTargetSendVariant{SessionId: *session}}, nil
	}
	return nil, nil
}

func automationCodeArgs(codeArgs *string) (json.RawMessage, error) {
	if codeArgs == nil {
		return nil, nil
	}
	args, ok := parseJSONValue(*codeArgs)
	if !ok {
		return nil, errors.New("Invalid --code-args JSON value")
	}
	return args, nil
}

func automationPrompt(m *Matches) (*string, int) {
	raw := m.Optional("prompt")
	if raw == nil {
		return nil, 0
	}
	text, err := readTextInput(*raw, "prompt")
	if err == nil {
		return &text, 0
	}
	var rejected *textInputError
	if errors.As(err, &rejected) && rejected.kind == textInputStdin {
		return nil, exitWith(rejected)
	}
	return nil, localUsage(m, err.Error())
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
		return api.AutomationTrigger{At: &api.AutomationTriggerAtVariant{At: *opts.at, TimeZone: opts.timeZone}}, nil
	case opts.every != nil:
		return api.AutomationTrigger{Every: &api.AutomationTriggerEveryVariant{Every: *opts.every, TimeZone: opts.timeZone}}, nil
	case opts.cron != nil:
		return api.AutomationTrigger{Cron: &api.AutomationTriggerCronVariant{Cron: *opts.cron, TimeZone: opts.timeZone}}, nil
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

func buildCreateInput(opts automationCreateOptions) (api.AutomationCreateInput, error) {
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
	if (opts.prompt != nil) == (opts.codeFile != nil) {
		return input, errors.New("Specify exactly one of -- <prompt> or --code-file <file name>")
	}
	if opts.codeArgs != nil && opts.codeFile == nil {
		return input, errors.New("--code-args goes with --code-file")
	}
	args, err := automationCodeArgs(opts.codeArgs)
	if err != nil {
		return input, err
	}
	action := api.AutomationAction{}
	if opts.prompt != nil {
		action.Prompt = &api.AutomationActionPromptVariant{Prompt: *opts.prompt}
	} else {
		action.Code = &api.AutomationActionCodeVariant{CodeFile: *opts.codeFile, CodeArgs: args}
	}
	return api.AutomationCreateInput{Name: opts.name, Trigger: trigger, Action: action, Target: target, ExpiresAt: opts.expires}, nil
}

func automationCreate(m *Matches) int {
	prompt, code := automationPrompt(m)
	if code != 0 {
		return code
	}
	name, _ := m.Value("name")
	opts := automationCreateOptions{
		name: name,
		at:   m.Optional("at"), every: m.Optional("every"), cron: m.Optional("cron"),
		eventServer: m.Optional("event_server"), event: m.Optional("event"), eventArgs: m.Optional("event_args"),
		timeZone: m.Optional("time_zone"), expires: m.Optional("expires"), prompt: prompt,
		codeFile: m.Optional("code_file"), codeArgs: m.Optional("code_args"),
		session: m.Optional("session"), agent: m.Optional("agent"),
	}
	payload, err := buildCreateInput(opts)
	if err != nil {
		return automationInvalid(m, err)
	}
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("POST", api.EndpointAutomationCreate.Path, nil, payload))
	})
}

type automationUpdateOptions struct {
	at, every, cron, timeZone, prompt, codeFile, codeArgs, session, agent *string
}

func scheduleTrigger(opts automationUpdateOptions) (*api.AutomationScheduleTrigger, error) {
	if opts.at == nil && opts.every == nil && opts.cron == nil {
		if opts.timeZone != nil {
			return nil, errors.New("--time-zone goes with a new trigger: --at, --every or --cron")
		}
		return nil, nil
	}
	switch {
	case opts.at != nil:
		return &api.AutomationScheduleTrigger{At: &api.AutomationScheduleTriggerAt{At: *opts.at, TimeZone: opts.timeZone}}, nil
	case opts.every != nil:
		return &api.AutomationScheduleTrigger{Every: &api.AutomationScheduleTriggerEvery{Every: *opts.every, TimeZone: opts.timeZone}}, nil
	}
	return &api.AutomationScheduleTrigger{Cron: &api.AutomationScheduleTriggerCron{Cron: *opts.cron, TimeZone: opts.timeZone}}, nil
}

func buildUpdateInput(opts automationUpdateOptions) (api.AutomationUpdateInput, error) {
	var input api.AutomationUpdateInput
	trigger, err := scheduleTrigger(opts)
	if err != nil {
		return input, err
	}
	target, err := automationTarget(opts.session, opts.agent)
	if err != nil {
		return input, err
	}
	args, err := automationCodeArgs(opts.codeArgs)
	if err != nil {
		return input, err
	}
	return api.AutomationUpdateInput{Trigger: trigger, CodeFile: opts.codeFile, CodeArgs: args, Prompt: opts.prompt, Target: target}, nil
}

func automationUpdate(m *Matches) int {
	prompt, code := automationPrompt(m)
	if code != 0 {
		return code
	}
	opts := automationUpdateOptions{
		at: m.Optional("at"), every: m.Optional("every"), cron: m.Optional("cron"), timeZone: m.Optional("time_zone"),
		prompt: prompt, codeFile: m.Optional("code_file"), codeArgs: m.Optional("code_args"),
		session: m.Optional("session"), agent: m.Optional("agent"),
	}
	payload, err := buildUpdateInput(opts)
	if err != nil {
		return automationInvalid(m, err)
	}
	id, _ := m.Value("id")
	route := "/api/automation/" + sock.EncodeURIComponent(id)
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		return printAnswered(client.Answer("PATCH", route, nil, payload))
	})
}
