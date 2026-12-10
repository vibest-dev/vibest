package cli

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

var namedCommand = regexp.MustCompile("`(?:env -u VIBEST_SESSION_ID )?(vibest(?: [^`]*)?)`")

func subcommand(command *Command, word string) *Command {
	for _, sub := range command.Subcommands {
		if sub.Name == word {
			return sub
		}
		for _, alias := range sub.Aliases {
			if alias == word {
				return sub
			}
		}
	}
	return nil
}

func hasFlag(command *Command, word string) bool {
	name := strings.TrimPrefix(word, "--")
	for _, arg := range command.Args {
		if arg.Long == name {
			return true
		}
	}
	return false
}

func commandProblem(root *Command, line string) string {
	command := root
	positional := false
	for _, word := range strings.Fields(line)[1:] {
		switch {
		case word == "--" || strings.HasPrefix(word, "<"):
			positional = true
		case strings.HasPrefix(word, "--"):
			if !hasFlag(command, word) {
				return "no flag " + word + " on " + command.Name
			}
		case !positional && subcommand(command, word) != nil:
			command = subcommand(command, word)
		case len(command.positionals()) > 0:
			positional = true
		default:
			return "no command " + word + " under " + command.Name
		}
	}
	return ""
}

func contractSamples(t *testing.T) []string {
	data, err := os.ReadFile("../api/testdata/errors.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSpace(string(data)), "\n")
}

func contractError(t *testing.T, tag string) (status, body, stderr string) {
	for _, line := range contractSamples(t) {
		parsed, _ := sock.ParseJSON([]byte(line))
		sample := parsed.(*sock.Object)
		value, _ := sample.Get("body")
		object := value.(*sock.Object)
		if got, _ := object.Get("_tag"); got != tag {
			continue
		}
		number, _ := sample.Get("status")
		code, _ := number.(interface{ Int64() (int64, error) }).Int64()
		tagged, _ := api.TaggedErrorFromObject(int(code), object)
		return fmt.Sprintf("%d %s", code, http.StatusText(int(code))), sock.JSON(object), tagged.Error() + "\n"
	}
	t.Fatalf("the contract declares no %s", tag)
	return "", "", ""
}

func TestEveryDeclaredErrorRendersItsGuidanceAndNamesRealCommands(t *testing.T) {
	root := rootCommand()
	if commandProblem(root, "vibest issue nosuch") == "" || commandProblem(root, "vibest ls --nosuch") == "" || commandProblem(root, "vibest ls --stopped") != "" {
		t.Fatal("commandProblem does not tell real commands from made-up ones")
	}
	named := 0
	for _, line := range contractSamples(t) {
		parsed, err := sock.ParseJSON([]byte(line))
		if err != nil {
			t.Fatal(err)
		}
		sample := parsed.(*sock.Object)
		status, _ := sample.Get("status")
		body, _ := sample.Get("body")
		code, _ := status.(interface{ Int64() (int64, error) }).Int64()
		tagged, ok := api.TaggedErrorFromObject(int(code), body.(*sock.Object))
		if !ok || tagged.Message == "" || tagged.Action == "" {
			t.Errorf("%s: not a guided error", line)
			continue
		}
		next := "\nNext: "
		if tagged.ActionBy == "user" {
			next = "\nNext (the user): "
		}
		if want := tagged.Tag + ": " + tagged.Message + next + tagged.Action; tagged.Error() != want {
			t.Errorf("%s renders %q, want %q", tagged.Tag, tagged.Error(), want)
		}
		for _, match := range namedCommand.FindAllStringSubmatch(tagged.Action, -1) {
			named++
			if problem := commandProblem(root, match[1]); problem != "" {
				t.Errorf("%s names %q: %s", tagged.Tag, match[1], problem)
			}
		}
	}
	if named < 20 {
		t.Errorf("only %d commands named in the actions; the pattern no longer finds them", named)
	}
}

type contractRoute struct {
	method  string
	pattern []string
	access  []string
}

func contractRoutes(t *testing.T) []contractRoute {
	data, err := os.ReadFile("../../packages/protocol/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var contract struct {
		Access  map[string]json.RawMessage `json:"access"`
		OpenAPI struct {
			Paths map[string]map[string]struct {
				OperationID string `json:"operationId"`
			} `json:"paths"`
		} `json:"openapi"`
	}
	if err := json.Unmarshal(data, &contract); err != nil {
		t.Fatal(err)
	}
	var routes []contractRoute
	for path, methods := range contract.OpenAPI.Paths {
		for method, operation := range methods {
			var levels []string
			raw := contract.Access[operation.OperationID]
			if json.Unmarshal(raw, &levels) != nil {
				var level string
				_ = json.Unmarshal(raw, &level)
				levels = []string{level}
			}
			routes = append(routes, contractRoute{strings.ToUpper(method), strings.Split(path, "/"), levels})
		}
	}
	return routes
}

func routeAccess(routes []contractRoute, method, target string) ([]string, bool) {
	path, _, _ := strings.Cut(target, "?")
	got := strings.Split(path, "/")
	for _, route := range routes {
		if route.method != method || len(route.pattern) != len(got) {
			continue
		}
		same := true
		for i, part := range route.pattern {
			if !strings.HasPrefix(part, "{") && part != got[i] {
				same = false
			}
		}
		if same {
			return route.access, true
		}
	}
	return nil, false
}

func agentMayCall(levels []string) bool {
	for _, level := range levels {
		switch level {
		case "open", "agent", "owner", "session":
			return true
		}
	}
	return false
}

func agentRefusal(t *testing.T, routes []contractRoute, version, line string) string {
	var argv []string
	for _, word := range strings.Fields(line)[1:] {
		if strings.HasPrefix(word, "<") {
			word = "x"
		}
		argv = append(argv, word)
	}
	got := runParity(t, version, &parityCase{Argv: argv, Agent: true})
	if strings.Contains(got.stderr, "Forbidden") {
		return "the CLI refuses agents"
	}
	for _, request := range got.requests {
		call := request.([]any)
		method, target := call[0].(string), call[1].(string)
		if levels, ok := routeAccess(routes, method, target); ok && !agentMayCall(levels) {
			return method + " " + target + " is open to " + strings.Join(levels, ", ") + " only"
		}
	}
	return ""
}

func TestEveryCommandAnActionNamesMayBeRunByWhoTakesIt(t *testing.T) {
	version := binaryVersion(t)
	routes := contractRoutes(t)
	if agentRefusal(t, routes, version, "vibest project ls") == "" || agentRefusal(t, routes, version, "vibest ls --stopped") != "" {
		t.Fatal("agentRefusal does not tell agent commands from user commands")
	}
	checked := map[string]string{}
	for _, line := range contractSamples(t) {
		parsed, _ := sock.ParseJSON([]byte(line))
		value, _ := parsed.(*sock.Object).Get("body")
		tagged, _ := api.TaggedErrorFromObject(0, value.(*sock.Object))
		if tagged.ActionBy == "user" {
			continue
		}
		for _, match := range namedCommand.FindAllStringSubmatch(tagged.Action, -1) {
			refusal, seen := checked[match[1]]
			if !seen {
				refusal = agentRefusal(t, routes, version, match[1])
				checked[match[1]] = refusal
			}
			if refusal != "" {
				t.Errorf("%s tells the caller to run %q, but %s; name a command the caller may run, or set actionBy user", tagged.Tag, match[1], refusal)
			}
		}
	}
}
