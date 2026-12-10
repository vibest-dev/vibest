package testkit

import (
	"bytes"
	"go/format"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGoSourcesAreGofmtFormatted(t *testing.T) {
	for _, root := range []string{"../..", "../../../skills"} {
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") {
				return err
			}
			source, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			formatted, err := format.Source(source)
			if err != nil {
				return err
			}
			if !bytes.Equal(source, formatted) {
				t.Errorf("%s is not gofmt-formatted: run pnpm exec turbo run format --filter=go --filter=skills", path)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}
