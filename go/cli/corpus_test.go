package cli

import (
	"encoding/json"
	"os"
	"strings"
	"sync"
	"testing"
)

const (
	updateCorpusEnv = "VIBEST_CORPUS_UPDATE"
	versionMark     = "<version>"
)

type corpusCase struct {
	Args  []string `json:"args"`
	Color bool     `json:"color"`
	outcome
}

var parseErrorArgs = [][]string{
	{"session"},
	{"project"},
	{"harness"},
	{"agent"},
	{"mcp"},
	{"machine"},
	{"skill"},
	{"server"},
	{"auth"},
	{"secret"},
	{"automation"},
	{"issue"},
	{"attention"},
	{"--version"},
	{"-v"},
	{"run", "-v"},
	{"--help=true"},
	{"--help=false"},
	{"--help=maybe"},
	{"--no-help"},
	{"--no-help=x"},
	{"-h", "-h"},
	{"--version", "--help"},
	{"--bogus"},
	{"-x"},
	{"sned", "ses_1", "hi"},
	{"skill", "list"},
	{"ls", "--al"},
	{"run", "--titel", "x", "hi"},
	{"nope"},
	{"run"},
	{"run", "--harness"},
	{"run", "--env", "X", "hi"},
	{"run", "--env", "=v", "hi"},
	{"run", "--env", "A=1", "hi", "there", "extra"},
	{"mcp", "add"},
	{"mcp", "add", "s", "--idle-timeout", "abc"},
	{"mcp", "exec", "--timeout", "1.5"},
	{"secret", "list", "--format", "xml"},
	{"secret", "list", "--format", "jso"},
	{"auth", "list", "--format"},
	{"run", "--new", "--new", "hi"},
	{"--new", "run"},
	{"--harness", "x", "run", "hi"},
	{"project", "add", "a", "b"},
	{"project", "--bogus"},
	{"peek", "ses_1", "--lines", "x"},
	{"send"},
	{"send", "ses_1"},
	{"-d", "--detach"},
	{"--new=maybe"},
	{"--no-new=x"},
	{"mcp", "rm"},
	{"machine", "rm"},
	{"machine", "remove", "a", "b"},
	{"completion"},
	{"completion", "tcsh"},
	{"completion", "zs"},
	{"update", "--restart-agents-after", "x"},
	{"harness", "ls", "--machine", ""},
	{"run", "--machine", "", "hi"},
	{"issue", "nope"},
	{"attention", "--x"},
	{"session", "link"},
	{"session", "link", "--chain"},
	{"ls", "extra"},
	{"result"},
	{"--", "run"},
	{"skill", "get"},
	{"skill", "get", "a", "b"},
	{"login", "--bogus"},
	{"connect", "--x"},
	{"harness", "hook", "--help"},
	{"harness", "hook", "-v"},
	{"daemon", "--foreground", "--help"},
	{"-hv"},
	{"-vh"},
	{"--hel"},
	{"--vers"},
	{"auth", "login", "--answer"},
	{"secret", "has"},
	{"ls", "-1"},
	{"help"},
	{"session", "help"},
	{"send", "ses_1", "hi", "--wat"},
	{"--help=yes"},
	{"-h=1"},
	{"run", "--help=true"},
	{"ls", "-h", "on"},
	{"run", "--version=1"},
	{"session", "link", "--help"},
	{"--no-version"},
	{"-hh"},
	{"harness", "hook"},
	{"issue", "ls", "--status", "nope"},
	{"issue", "ls", "--status"},
	{"send", "--to", "x"},
}

func commandPaths(cmd *Command, path []string) [][]string {
	paths := [][]string{path}
	for _, sub := range cmd.Subcommands {
		paths = append(paths, commandPaths(sub, append(append([]string{}, path...), sub.Name))...)
	}
	return paths
}

func helpArgs() [][]string {
	var out [][]string
	for _, path := range commandPaths(rootCommand(), nil) {
		for _, flag := range []string{"--help", "-h"} {
			out = append(out, append(append([]string{}, path...), flag))
		}
	}
	return out
}

func withColors(args [][]string) []corpusCase {
	var out []corpusCase
	for _, words := range args {
		for _, color := range []bool{false, true} {
			out = append(out, corpusCase{Args: words, Color: color})
		}
	}
	return out
}

func runCase(t testing.TB, bin string, c corpusCase) outcome {
	var extra []string
	if c.Color {
		extra = append(extra, "CLICOLOR_FORCE=1")
	}
	env := isolatedEnv(t, extra...)
	return invocation{bin: bin, args: c.Args, env: env, dir: t.TempDir()}.run(t)
}

func runAll(t *testing.T, bin string, cases []corpusCase) []outcome {
	out := make([]outcome, len(cases))
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	for i := range cases {
		wg.Add(1)
		limit <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-limit }()
			out[i] = runCase(t, bin, cases[i])
		}()
	}
	wg.Wait()
	return out
}

func corpus(t *testing.T, fixture string, args [][]string) []corpusCase {
	t.Helper()
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	if os.Getenv(updateCorpusEnv) == "1" {
		cases := withColors(args)
		for i, got := range runAll(t, vibestBin, cases) {
			cases[i].outcome = got
		}
		data, err := json.MarshalIndent(cases, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		data = []byte(strings.ReplaceAll(string(data), version, versionMark))
		if err := os.WriteFile(fixture, append(data, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(fixture)
	if err != nil {
		t.Fatalf("%v (write it with %s=1 go test ./go/cli/ after a deliberate change of the surface)", err, updateCorpusEnv)
	}
	data = []byte(strings.ReplaceAll(string(data), versionMark, version))
	var cases []corpusCase
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

func compareCorpus(t *testing.T, cases []corpusCase) {
	for i, got := range runAll(t, vibestBin, cases) {
		want := cases[i]
		if got != want.outcome {
			t.Errorf("vibest %s (color %v):\nwant %#v\ngot  %#v", strings.Join(want.Args, " "), want.Color, want.outcome, got)
		}
	}
}

func TestHelpCorpus(t *testing.T) {
	cases := corpus(t, "testdata/help.json", helpArgs())
	if len(cases) < 300 {
		t.Fatalf("help corpus has %d cases", len(cases))
	}
	compareCorpus(t, cases)
}

func TestParseErrorCorpus(t *testing.T) {
	compareCorpus(t, corpus(t, "testdata/parse_errors.json", parseErrorArgs))
}

func TestCompletionScripts(t *testing.T) {
	compareCorpus(t, corpus(t, "testdata/completions.json", [][]string{{"completion", "bash"}, {"completion", "zsh"}, {"completion", "fish"}}))
}

func TestInvalidUTF8Argument(t *testing.T) {
	got := invocation{bin: vibestBin, args: []string{"ls", "\xff"}, env: isolatedEnv(t)}.run(t)
	want := outcome{Code: 2, Stderr: "vibest: arguments must be valid UTF-8\n"}
	if got != want {
		t.Fatalf("want %#v got %#v", want, got)
	}
}
