package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func TestResolvePathMatchesNodePathResolve(t *testing.T) {
	cwd := "/Users/dinq/work/repo"
	for raw, want := range map[string]string{
		".":                    "/Users/dinq/work/repo",
		"":                     "/Users/dinq/work/repo",
		"..":                   "/Users/dinq/work",
		"../other/sub/":        "/Users/dinq/work/other/sub",
		"/abs/path/":           "/abs/path",
		"/abs/../clean/./dir/": "/clean/dir",
		"/":                    "/",
		"/../..":               "/",
	} {
		if got := resolveLexicalPath(cwd, raw); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
}

func TestIsProjectPrefixMatchesSchemaRegex(t *testing.T) {
	for value, want := range map[string]bool{
		"prj_12345678":                    true,
		"prj_1234567890abcdef1234567890":  true,
		"prj_1234567":                     false,
		"prj_1234567890abcdef12345678901": false,
		"prj_1234-678":                    false,
		"./prj_12345678":                  false,
	} {
		if isProjectPrefix(value) != want {
			t.Errorf("%q: want %v", value, want)
		}
	}
}

func TestLossyStringReplacesEachMaximalInvalidSubpart(t *testing.T) {
	const r = "\xef\xbf\xbd"
	for raw, want := range map[string]string{
		"ok":           "ok",
		"a\xffb":       "a" + r + "b",
		"a\xe2\x82b":   "a" + r + "b",
		"\xf0\x9f\x98": r,
		"\xed\xa0\x80": r + r + r,
		"\xc0\xaf":     r + r,
	} {
		if got := sock.LossyUTF8([]byte(raw)); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
}
