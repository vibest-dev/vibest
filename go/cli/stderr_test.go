package cli

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

var stderrWriters = map[string]string{
	"WriteStderr":            "the writer itself",
	"WriteStderrLine":        "the writer itself",
	"exitWith":               "the one error printer: a tagged first line, exit 1",
	"usageFailure":           "a usage error, exit 2",
	"notice":                 "a line that is not a failure, after the command's result",
	"TerminalUI.WriteStderr": "the interactive screens of bare vibest, which every Ui.WriteStderr call reaches",
	"Run":                    "cobra's own usage errors",
	"runHarnessHook":         "a harness hook's own stderr",
	"runShown":               "a child process the person watches",
	"runInstallerScript":     "a child process the person watches",
	"runInherit":             "a child process the person watches",
	"runThere":               "ssh to another machine, which the person watches",
	"machineLogin":           "ssh to another machine, which the person watches",
}

func TestTheErrorPrinterKnowsATaggedLine(t *testing.T) {
	for line, tagged := range map[string]bool{"SessionNotFound: no session ses_1": true, "SessionNotFound": true, "SessionNotFound\nNext: x": true, "no session": false, "Error: x": true, "HTTP 500": false} {
		if taggedLine.MatchString(line) != tagged {
			t.Errorf("%q", line)
		}
	}
}

func TestOnlyTheErrorPrinterAndNoticesWriteStderr(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fset, name, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range parsed.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			owner := fn.Name.Name
			if fn.Recv != nil {
				if ident, ok := fn.Recv.List[0].Type.(*ast.Ident); ok {
					owner = ident.Name + "." + owner
				}
			}
			if _, allowed := stderrWriters[owner]; allowed {
				continue
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				switch n := node.(type) {
				case *ast.Ident:
					if n.Name == "WriteStderr" || n.Name == "WriteStderrLine" {
						t.Errorf("%s: %s writes stderr with %s; a failure goes through exitWith, another line through notice", fset.Position(n.Pos()), owner, n.Name)
					}
				case *ast.SelectorExpr:
					if n.Sel.Name == "WriteStderr" {
						return false
					}
					if pkg, ok := n.X.(*ast.Ident); ok && pkg.Name == "os" && n.Sel.Name == "Stderr" {
						t.Errorf("%s: %s uses os.Stderr; a failure goes through exitWith, another line through notice", fset.Position(n.Pos()), owner)
					}
				}
				return true
			})
		}
	}
}
