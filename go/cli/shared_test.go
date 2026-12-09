package cli

import "testing"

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
		if got := lossyString([]byte(raw)); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
}
