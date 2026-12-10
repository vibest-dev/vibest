package cli

import (
	"bufio"
	"bytes"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

func readerOf(text string) *bufio.Reader {
	return bufio.NewReader(strings.NewReader(text))
}

func TestAskChoiceSelectsDefaultAndExplicitOptionsAndRepromptsOnInvalid(t *testing.T) {
	var out bytes.Buffer
	if got, ok := askChoiceWith("Pick", []string{"alpha", "beta"}, readerOf("\n"), &out); !ok || got != 0 {
		t.Errorf("default: %d %v", got, ok)
	}
	if out.String() != "Pick\n  1. alpha\n  2. beta\nChoose [1]: " {
		t.Errorf("prompt %q", out.String())
	}
	out.Reset()
	if got, ok := askChoiceWith("Pick", []string{"alpha", "beta"}, readerOf("9\n0\nx\n-1\n+1\n9999999999999999999999999\n 2 \r\n"), &out); !ok || got != 1 {
		t.Errorf("explicit: %d %v", got, ok)
	}
	if n := strings.Count(out.String(), "Choose [1]: "); n != 7 {
		t.Errorf("prompts %d", n)
	}
}

func TestAskChoiceReturnsNoneOnEOFOrEmptyChoices(t *testing.T) {
	var out bytes.Buffer
	if _, ok := askChoiceWith("Pick", []string{"a", "b"}, readerOf(""), &out); ok {
		t.Error("eof")
	}
	if _, ok := askChoiceWith("Pick", []string{"a", "b"}, readerOf("99\n"), &out); ok {
		t.Error("invalid then eof")
	}
	out.Reset()
	if _, ok := askChoiceWith("Pick", nil, readerOf("1\n"), &out); ok || out.Len() != 0 {
		t.Error("empty choices")
	}
}

func TestAskConfirmHandlesDefaultsCaseInsensitivityAndEOF(t *testing.T) {
	cases := []struct {
		input      string
		defaultYes bool
		want       bool
		prompt     string
	}{
		{"\n", false, false, "Apply? [y/N]: "},
		{"   \r\n", true, true, "Save? [Y/n]: "},
		{"y\n", false, true, "Apply? [y/N]: "},
		{"Y\n", false, true, "Apply? [y/N]: "},
		{"yes\n", false, true, "Apply? [y/N]: "},
		{"  YeS \n", false, true, "Apply? [y/N]: "},
		{"n\n", true, false, "Save? [Y/n]: "},
		{"no\n", true, false, "Save? [Y/n]: "},
		{"ye\n", true, false, "Save? [Y/n]: "},
		{"yess\n", true, false, "Save? [Y/n]: "},
		{"", false, false, "Apply? [y/N]: "},
		{"", true, false, "Save? [Y/n]: "},
	}
	for _, c := range cases {
		prompt := "Apply?"
		if c.defaultYes {
			prompt = "Save?"
		}
		var out bytes.Buffer
		if got := askConfirmWith(prompt, c.defaultYes, readerOf(c.input), &out); got != c.want || out.String() != c.prompt {
			t.Errorf("%q default=%v: got %v prompt %q", c.input, c.defaultYes, got, out.String())
		}
	}
}

func TestPastedMultilineAnswersFlowAcrossConsecutivePrompts(t *testing.T) {
	input := readerOf("2\ny\n1\n\n")
	var out bytes.Buffer
	if got, ok := askChoiceWith("Runtime?", []string{"herdr", "hc"}, input, &out); !ok || got != 1 {
		t.Error("runtime")
	}
	if !askConfirmWith("Save runtime?", false, input, &out) {
		t.Error("save runtime")
	}
	if got, ok := askChoiceWith("Harness?", []string{"claude", "pi"}, input, &out); !ok || got != 0 {
		t.Error("harness")
	}
	if !askConfirmWith("Save harness?", true, input, &out) {
		t.Error("save harness")
	}
}

func TestLineDiffMatchesTypescriptLCSSemantics(t *testing.T) {
	cases := []struct {
		before, after string
		want          []string
	}{
		{"", "{\n  \"entries\": []\n}\n", []string{"+{", "+  \"entries\": []", "+}"}},
		{"", "", []string{"+"}},
		{"a\nb\n", "a\nb\n", []string{" a", " b"}},
		{`{"entries":[]}`, `{"entries":[{"path":"/p"}]}`, []string{`+{"entries":[{"path":"/p"}]}`, `-{"entries":[]}`}},
		{"keep\nold\nend\n", "keep\nnew\nend\n", []string{" keep", "+new", "-old", " end"}},
		{"a\nb\nc\n", "a\nc\nd\n", []string{" a", "-b", " c", "+d"}},
		{"a\n\n", "a\n", []string{" a", "-"}},
		{"a\n", "", []string{"+", "-a"}},
	}
	for _, c := range cases {
		if got := lineDiff(c.before, c.after); !slices.Equal(got, c.want) {
			t.Errorf("%q -> %q: got %q", c.before, c.after, got)
		}
	}
}

func TestReadLineFDTimeoutReturnsNoneOnTimeoutAndPreservesPastedLines(t *testing.T) {
	fds, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		t.Fatal(err)
	}
	reader, writer := fds[0], fds[1]
	defer syscall.Close(reader)
	if _, ok := readLineFDTimeout(reader, 30*time.Millisecond); ok {
		t.Error("timeout should give none")
	}
	if _, err := syscall.Write(writer, []byte("1\r\ny\n")); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"1", "y"} {
		if got, ok := readLineFDTimeout(reader, time.Second); !ok || got != want {
			t.Errorf("got %q %v want %q", got, ok, want)
		}
	}
	syscall.Close(writer)
	if _, ok := readLineFDTimeout(reader, time.Second); ok {
		t.Error("closed writer should give none")
	}
}
