package testkit

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const homeEntryFile = "../../cmd/vibest/main.go"

var homeDirFuncs = map[string]bool{"os.UserHomeDir": true, "os.UserConfigDir": true, "os.UserCacheDir": true}

var envReaders = map[string]bool{"os.Getenv": true, "os.LookupEnv": true, "sock.NonEmptyEnv": true}

func isHomeVariable(name string) bool {
	return name == "HOME" || name == "VIBEST_HOME" || strings.HasPrefix(name, "XDG_")
}

func TestOnlyTheEntryFileReadsTheHomeDirectory(t *testing.T) {
	for _, root := range []string{"../..", "../../../skills"} {
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") || path == homeEntryFile {
				return err
			}
			fset := token.NewFileSet()
			parsed, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				return err
			}
			ast.Inspect(parsed, func(node ast.Node) bool {
				if selector, ok := node.(*ast.SelectorExpr); ok && homeDirFuncs[qualifiedName(selector)] {
					t.Errorf("%s: %s reads the home directory; resolve it in %s and pass it down", fset.Position(selector.Pos()), qualifiedName(selector), homeEntryFile)
				}
				call, ok := node.(*ast.CallExpr)
				if !ok || len(call.Args) == 0 {
					return true
				}
				selector, ok := call.Fun.(*ast.SelectorExpr)
				if !ok || !envReaders[qualifiedName(selector)] {
					return true
				}
				literal, ok := call.Args[0].(*ast.BasicLit)
				if !ok || literal.Kind != token.STRING {
					return true
				}
				if name, err := strconv.Unquote(literal.Value); err == nil && isHomeVariable(name) {
					t.Errorf("%s: %s(%q) reads the home directory; resolve it in %s and pass it down", fset.Position(call.Pos()), qualifiedName(selector), name, homeEntryFile)
				}
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

func qualifiedName(selector *ast.SelectorExpr) string {
	pkg, ok := selector.X.(*ast.Ident)
	if !ok {
		return ""
	}
	return pkg.Name + "." + selector.Sel.Name
}
