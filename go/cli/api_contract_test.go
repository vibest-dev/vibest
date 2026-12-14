package cli

import (
	"encoding/json"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

type contractSchema struct {
	Ref        string                     `json:"$ref"`
	Properties map[string]json.RawMessage `json:"properties"`
}

type contractOperation struct {
	ID         string `json:"operationId"`
	Access     any    `json:"x-vibest-access"`
	Raw        *bool  `json:"x-vibest-raw"`
	Here       string `json:"x-vibest-here"`
	Project    string `json:"x-vibest-project"`
	Parameters []struct {
		Name string `json:"name"`
		In   string `json:"in"`
	} `json:"parameters"`
	RequestBody *struct {
		Content map[string]struct {
			Schema contractSchema `json:"schema"`
		} `json:"content"`
	} `json:"requestBody"`
}

type contract struct {
	Paths      map[string]map[string]contractOperation `json:"paths"`
	Components struct {
		Schemas map[string]contractSchema `json:"schemas"`
	} `json:"components"`
}

func readContract(t *testing.T) contract {
	data, err := os.ReadFile("../../packages/protocol/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var c contract
	if err := json.Unmarshal(data, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func remoteOnly(access any) bool {
	kinds, ok := access.([]any)
	if !ok {
		kinds = []any{access}
	}
	return !slices.ContainsFunc(kinds, func(kind any) bool { return kind != "remote" })
}

func sampleValue(field Field) any {
	var value any
	switch field.Kind {
	case KindInt, KindNumber:
		value = json.Number("1")
	case KindBool:
		value = true
	case KindJSON:
		value = sock.NewObject()
	default:
		value = "v w"
	}
	if field.List {
		return []any{value, value}
	}
	return value
}

func TestEveryOperationInTheContractIsReachableThroughVibestApiWithEachField(t *testing.T) {
	c := readContract(t)
	commands := map[string]*Command{}
	for _, sub := range apiCommand().Subcommands {
		commands[sub.Name] = sub
	}
	operations := map[string]*Operation{}
	for i := range Operations {
		operations[Operations[i].ID] = &Operations[i]
	}
	for _, path := range slices.Sorted(maps.Keys(c.Paths)) {
		for method, contractOp := range c.Paths[path] {
			id := contractOp.ID
			op, cmd := operations[id], commands[id]
			if remoteOnly(contractOp.Access) {
				if op != nil || cmd != nil {
					t.Errorf("%s: only another vibestd may call it, yet vibest api offers it", id)
				}
				continue
			}
			if contractOp.Raw != nil && !*contractOp.Raw {
				if cmd != nil || op == nil || op.Raw {
					t.Errorf("%s: internal operation must stay in output metadata and out of vibest api", id)
				}
				continue
			}
			if op == nil || cmd == nil {
				t.Errorf("%s: not a vibest api command", id)
				continue
			}
			if op.Method != strings.ToUpper(method) || op.Path != path {
				t.Errorf("%s: %s %s, the contract says %s %s", id, op.Method, op.Path, strings.ToUpper(method), path)
			}
			want := map[string]Place{}
			for _, parameter := range contractOp.Parameters {
				switch parameter.In {
				case "path":
					want[parameter.Name] = PlacePath
				case "query":
					want[parameter.Name] = PlaceQuery
				}
			}
			if contractOp.RequestBody != nil {
				schema := contractOp.RequestBody.Content["application/json"].Schema
				if schema.Ref != "" {
					schema = c.Components.Schemas[schema.Ref[strings.LastIndex(schema.Ref, "/")+1:]]
				}
				for name := range schema.Properties {
					want[name] = PlaceBody
				}
			}
			flags := map[string]bool{}
			for _, arg := range cmd.Args {
				flags[arg.Long] = true
			}
			input := sock.NewObject()
			got := map[string]Place{}
			for _, field := range op.Fields {
				got[field.Name] = field.Place
				input.Set(field.Name, sampleValue(field))
				if isFlag(field) != flags[flagName(field.Name)] {
					t.Errorf("%s: field %s of kind %v has flag --%s: %v", id, field.Name, field.Kind, flagName(field.Name), flags[flagName(field.Name)])
				}
			}
			if !flags["data"] {
				t.Errorf("%s: no --data", id)
			}
			if !maps.Equal(got, want) {
				t.Errorf("%s: fields %v, the contract has %v", id, got, want)
			}
			target, body, err := operationRequest(op, input)
			if err != nil {
				t.Errorf("%s: %v", id, err)
				continue
			}
			if strings.Contains(target, "{") {
				t.Errorf("%s: path parameter left in %s", id, target)
			}
			for name, place := range want {
				switch place {
				case PlaceQuery:
					if !strings.Contains(target, name+"=") {
						t.Errorf("%s: query field %s missing from %s", id, name, target)
					}
				case PlaceBody:
					if _, ok := body.(*sock.Object).Get(name); !ok {
						t.Errorf("%s: body field %s missing", id, name)
					}
				}
			}
		}
	}
}

func TestLsAndApiSessionListSendTheSameCallerHeaders(t *testing.T) {
	env := []string{"VIBEST_SESSION_ID=ses_caller", "VIBEST_PROCESS_ID=7"}
	h := newHarness(t, false)
	sent := map[string]map[string]string{}
	for _, c := range []struct {
		args  []string
		steps []*mockStep
	}{
		{[]string{"ls"}, []*mockStep{ok200(`{"data":[],"cursor":{},"environments":[]}`)}},
		{[]string{"api", "session.list"}, []*mockStep{ok200(pingReply(true)), ok200(`{"data":[],"cursor":{},"environments":[]}`)}},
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
	if !maps.Equal(sent["ls"], sent["api session.list"]) {
		t.Errorf("ls %v\napi session.list %v", sent["ls"], sent["api session.list"])
	}
	if sent["ls"][sock.HeaderSessionId] != "ses_caller;process=7" {
		t.Errorf("no session header: %v", sent["ls"])
	}
}
