package cli

import (
	"encoding/json"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"
)

var handWritten = []string{
	"archive",
	"auth", "auth login", "auth logout", "auth switch",
	"api",
	"completion",
	"connect",
	"doctor",
	"harness", "harness setup",
	"interrupt",
	"list",
	"machine", "machine add", "machine login", "machine update",
	"onboard",
	"read",
	"run",
	"secret", "secret import", "secret set",
	"send",
	"server", "server restart", "server start", "server status", "server stop",
	"skill", "skill get", "skill ls",
	"status",
	"stop",
	"update",
}

func commandPaths(cmd *Command, path []string, out []string) []string {
	for _, sub := range cmd.Subcommands {
		at := append(slices.Clip(path), sub.Name)
		out = append(out, strings.Join(at, " "))
		if sub.Name != "api" {
			out = commandPaths(sub, at, out)
		}
	}
	return out
}

func TestOnlyTheListedCommandsAreHandWritten(t *testing.T) {
	got := commandPaths(rootCommand(), nil, nil)
	slices.Sort(got)
	want := slices.Sorted(slices.Values(handWritten))
	if !slices.Equal(got, want) {
		t.Errorf("hand-written commands\n got %q\nwant %q", got, want)
	}
}

func TestEveryOperationACliOrAgentMayCallIsAVibestApiCommand(t *testing.T) {
	data, err := os.ReadFile("../../packages/protocol/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var contract struct {
		Access map[string]any `json:"access"`
	}
	if err := json.Unmarshal(data, &contract); err != nil {
		t.Fatal(err)
	}
	offered := map[string]bool{}
	for _, sub := range apiCommand().Subcommands {
		offered[sub.Name] = true
	}
	for _, id := range slices.Sorted(maps.Keys(contract.Access)) {
		kinds := []any{contract.Access[id]}
		if list, ok := contract.Access[id].([]any); ok {
			kinds = list
		}
		callable := slices.ContainsFunc(kinds, func(kind any) bool { return kind != "remote" })
		if callable != offered[id] {
			t.Errorf("%s (access %v): offered as vibest api %s is %v", id, contract.Access[id], id, offered[id])
		}
		delete(offered, id)
	}
	for id := range offered {
		t.Errorf("vibest api %s has no access entry in the contract", id)
	}
}

func TestListAndApiSessionListSendTheSameCallerHeaders(t *testing.T) {
	env := []string{"VIBEST_SESSION_ID=ses_caller", "VIBEST_PROJECT_ID=prj_caller", "VIBEST_HARNESS=claude", "VIBEST_RUNTIME=herdr", "VIBEST_PROCESS=7"}
	h := newHarness(t, false)
	sent := map[string]map[string]string{}
	for _, c := range []struct {
		args  []string
		steps []*mockStep
	}{
		{[]string{"list"}, []*mockStep{ok200(`{"data":[],"cursor":{}}`)}},
		{[]string{"api", "session.list"}, []*mockStep{ok200(pingReply(true)), ok200(`{"data":[],"cursor":{}}`)}},
	} {
		_ = os.Remove(h.sock)
		server := spawnScriptedServer(t, h.sock, c.steps...)
		out := h.run(t, c.args, env...)
		reqs := server.wait(t)
		last := reqs[len(reqs)-1]
		if out.Code != 0 || !strings.HasPrefix(last.Route, "/api/session") {
			t.Fatalf("%q: %+v %+v", c.args, out, reqs)
		}
		caller := map[string]string{}
		for name, value := range last.Headers {
			if strings.HasPrefix(name, "vibest-") {
				caller[name] = value
			}
		}
		sent[strings.Join(c.args, " ")] = caller
	}
	if !maps.Equal(sent["list"], sent["api session.list"]) {
		t.Errorf("list %v\napi session.list %v", sent["list"], sent["api session.list"])
	}
	if sent["list"]["vibest-session-id"] != "ses_caller" {
		t.Errorf("no session header: %v", sent["list"])
	}
}
