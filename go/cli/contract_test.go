package cli

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

const cliContract = ".agents/rules/http-api-and-naming.md section 6"

var workflowCommands = []string{
	"", "auth list", "auth login", "auth logout", "auth switch", "login",
	"harness setup", "machine add", "machine update", "machine login", "project clone",
	"secret has", "secret import", "server start", "server stop", "server status", "server restart",
	"skill list", "skill get", "update", "onboard", "doctor", "status", "completion", "connect",
}

var internalGroups = []string{"hook", "inbox", "remote", "watch", "event", "server"}

func operationCommand(operationID string) string {
	resource, operation, _ := strings.Cut(operationID, ".")
	if resource == "session" {
		return kebab(operation)
	}
	return resource + " " + kebab(operation)
}

type leaf struct {
	path string
	cmd  *Command
}

func leaves(cmd *Command, path []string) []leaf {
	var out []leaf
	if cmd.Run != nil {
		out = append(out, leaf{strings.Join(path, " "), cmd})
	}
	for _, sub := range cmd.Subcommands {
		out = append(out, leaves(sub, append(slices.Clip(path), sub.Name))...)
	}
	return out
}

func TestEveryCommandIsAnOperationOrADeclaredWorkflow(t *testing.T) {
	for _, l := range leaves(rootCommand(), nil) {
		endpoint := findEndpoint(strings.Fields(l.path))
		switch {
		case endpoint != nil:
		case l.cmd.Operation != "":
			if want := operationCommand(l.cmd.Operation); want != l.path {
				t.Errorf("vibest %s runs %s, so it is vibest %s (%s)", l.path, l.cmd.Operation, want, cliContract)
			}
			if group, _, _ := strings.Cut(l.cmd.Operation, "."); slices.Contains(internalGroups, group) {
				t.Errorf("vibest %s runs the internal operation %s (%s)", l.path, l.cmd.Operation, cliContract)
			}
		case slices.Contains(workflowCommands, l.path):
		default:
			t.Errorf("vibest %s is neither an operation nor a declared workflow (%s)", l.path, cliContract)
		}
	}
}

func TestNoCommandHasAnAliasOrAnOldVerb(t *testing.T) {
	code := 0
	var walk func(c *cobra.Command)
	walk = func(c *cobra.Command) {
		if len(c.Aliases) > 0 {
			t.Errorf("%s has aliases %v; a command has one name (%s)", c.CommandPath(), c.Aliases, cliContract)
		}
		if slices.Contains([]string{"ls", "rm", "result"}, c.Name()) {
			t.Errorf("%s: a listing is list, a removal remove, a session get (%s)", c.CommandPath(), cliContract)
		}
		for _, sub := range c.Commands() {
			walk(sub)
		}
	}
	walk(toCobra(rootCommand(), nil, &code))
}

func TestGeneratedCommandsAreSpelledFromTheirOperation(t *testing.T) {
	for _, endpoint := range Endpoints {
		path := strings.Join(endpoint.Command, " ")
		if endpoint.Command[len(endpoint.Command)-1] == "ls" || !strings.HasPrefix(endpoint.Path, "/api/") {
			t.Errorf("vibest %s: %s", path, cliContract)
		}
		for _, param := range endpoint.Params {
			if param.Index < 0 && param.Name != kebab(param.Field) {
				t.Errorf("vibest %s spells field %s as --%s, not --%s (%s)", path, param.Field, param.Name, kebab(param.Field), cliContract)
			}
		}
	}
}

var oldErrorTag = regexp.MustCompile(`\b(NoSuch[A-Z]\w*|Unknown[A-Z]\w*|\w+NotFoundError)\b`)

func TestNoOldStyleErrorTagInTheCLISource(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		source, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		parsed, err := parser.ParseFile(fset, name, source, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(parsed, func(node ast.Node) bool {
			literal, ok := node.(*ast.BasicLit)
			if !ok || literal.Kind != token.STRING {
				return true
			}
			text, err := strconv.Unquote(literal.Value)
			if err == nil && oldErrorTag.MatchString(text) {
				t.Errorf("%s: %q names a missing entity the old way; it is <Entity>NotFound (%s)", fset.Position(literal.Pos()), text, cliContract)
			}
			return true
		})
	}
}
