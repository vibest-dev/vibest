package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

type factsEnv struct {
	home string
}

func newFactsEnv(t *testing.T) factsEnv {
	return factsEnv{home: t.TempDir()}
}

func (f factsEnv) run(t *testing.T, argv ...string) outcome {
	env := []string{"PATH=/usr/bin:/bin", "HOME=" + f.home, "VIBEST_HOME=" + filepath.Join(f.home, "vibest"), "TERM=xterm-256color"}
	return invocation{bin: vibestBin, args: argv, env: env, dir: f.home}.run(t)
}

func hasEscape(got outcome) bool {
	return strings.Contains(got.Stdout, "\x1b") || strings.Contains(got.Stderr, "\x1b")
}

func plainText(text string) string {
	return strings.ToLower(strings.Join(strings.Fields(text), " "))
}

type pages struct {
	t        *testing.T
	env      factsEnv
	cache    map[string]string
	failures []string
}

func (p *pages) page(path []string) string {
	key := strings.Join(path, " ")
	if page, ok := p.cache[key]; ok {
		return page
	}
	argv := append(append([]string{}, path...), "--help")
	got := p.env.run(p.t, argv...)
	if got.Code != 0 || hasEscape(got) {
		p.failures = append(p.failures, fmt.Sprintf("%q: exit %d, escape %v", argv, got.Code, hasEscape(got)))
	}
	p.cache[key] = got.Stdout
	return got.Stdout
}

func (p *pages) require(path []string, fact, what string) {
	if fact == "" {
		return
	}
	if !strings.Contains(plainText(p.page(path)), plainText(fact)) {
		shown := strings.Join(path, " ")
		if shown == "" {
			shown = "vibest"
		}
		p.failures = append(p.failures, shown+" lost "+what+": "+fact)
	}
}

var runFlags = []string{"--title", "--provider", "--model", "--env", "--worktree-base", "--worktree", "--split", "--runtime", "--environment", "--project", "--agent", "--file", "--from", "--to", "--with", "--issue", "--runtime-session"}

type openAPI map[string]any

func object(value any) map[string]any {
	out, _ := value.(map[string]any)
	return out
}

func array(value any) []any {
	out, _ := value.([]any)
	return out
}

func text(value any) string {
	out, _ := value.(string)
	return out
}

func strs(value any) []string {
	var out []string
	for _, item := range array(value) {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func (root openAPI) resolve(schema map[string]any) map[string]any {
	if ref, ok := schema["$ref"].(string); ok {
		schemas := object(object(root["components"])["schemas"])
		schema = object(schemas[ref[strings.LastIndex(ref, "/")+1:]])
	}
	options, ok := schema["anyOf"].([]any)
	if !ok {
		return schema
	}
	for _, option := range options {
		if resolved := root.resolve(object(option)); resolved["type"] != "null" {
			return resolved
		}
	}
	return schema
}

func (root openAPI) choices(schema map[string]any) []string {
	schema = root.resolve(schema)
	if values, ok := schema["enum"].([]any); ok {
		choices := strs(values)
		if slices.Equal(choices, []string{"true", "false"}) {
			return nil
		}
		return choices
	}
	if schema["type"] == "array" {
		return root.choices(object(schema["items"]))
	}
	return nil
}

type field struct {
	name   string
	schema map[string]any
}

func (root openAPI) fields(operation map[string]any) []field {
	var out []field
	for _, parameter := range array(operation["parameters"]) {
		if text(object(parameter)["in"]) != "header" {
			out = append(out, field{text(object(parameter)["name"]), object(object(parameter)["schema"])})
		}
	}
	body := root.resolve(object(object(object(object(operation["requestBody"])["content"])["application/json"])["schema"]))
	properties := object(body["properties"])
	names := make([]string, 0, len(properties))
	for name := range properties {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		if name != "requestId" {
			out = append(out, field{name, object(properties[name])})
		}
	}
	return out
}

func kebab(name string) string {
	var out strings.Builder
	for _, ch := range name {
		if ch >= 'A' && ch <= 'Z' {
			out.WriteByte('-')
			out.WriteRune(ch + 'a' - 'A')
		} else {
			out.WriteRune(ch)
		}
	}
	return out.String()
}

func hint(cli map[string]any, name string) (string, map[string]any) {
	entry := object(cli["fields"])[name]
	if help, ok := entry.(string); ok {
		return help, nil
	}
	return text(object(entry)["help"]), object(entry)
}

func (p *pages) requireOperation(root openAPI, operation map[string]any) bool {
	cli := object(operation["x-cli"])
	if cli == nil {
		return false
	}
	path := strings.Fields(text(cli["command"]))
	parent := path[:len(path)-1]
	about := text(cli["about"])
	brief := about
	if b, ok := cli["brief"].(string); ok {
		brief = b
	}
	p.require(path, about, "description")
	p.require(parent, brief, "listing")
	p.require(parent, path[len(path)-1], "command")
	for _, alias := range strs(cli["aliases"]) {
		p.require(path, alias, "alias")
	}
	hidden := strs(cli["hide"])
	positionals := strs(cli["args"])
	for _, f := range root.fields(operation) {
		if slices.Contains(hidden, f.name) {
			continue
		}
		help, entry := hint(cli, f.name)
		p.require(path, help, "argument help")
		owned := kebab(f.name)
		if name, ok := entry["name"].(string); ok {
			owned = name
		}
		if slices.Contains(positionals, f.name) {
			p.require(path, owned, "argument")
		} else {
			p.require(path, "--"+owned, "flag")
			if short, ok := entry["short"].(string); ok {
				p.require(path, "-"+short, "short flag")
			}
		}
		if value, ok := entry["default"].(string); ok {
			p.require(path, value, "default")
		}
		for _, choice := range root.choices(f.schema) {
			p.require(path, choice, "choice")
		}
	}
	return true
}

func TestHelpPagesMatchTheProtocolCLIMetadata(t *testing.T) {
	data, err := os.ReadFile("../../packages/protocol/openapi.json")
	if err != nil {
		t.Fatal(err)
	}
	var root openAPI
	if err := json.Unmarshal(data, &root); err != nil {
		t.Fatal(err)
	}
	p := &pages{t: t, env: newFactsEnv(t), cache: map[string]string{}}
	saw := 0
	for _, methods := range object(root["paths"]) {
		for _, operation := range object(methods) {
			if p.requireOperation(root, object(operation)) {
				saw++
			}
		}
	}
	if saw <= 10 {
		t.Fatal("openapi had no x-cli commands")
	}
	for _, flag := range runFlags {
		p.require([]string{"run"}, flag, "run flag")
	}
	for _, fact := range []string{"PATHS", "FOR AI AGENTS", "vibest skill get core"} {
		p.require(nil, fact, "root footer")
	}
	rootPage := p.page(nil)
	shortFlag := p.env.run(t, "ls", "-h")
	if shortFlag.Code != 0 || hasEscape(shortFlag) {
		t.Fatalf("ls -h: %#v", shortFlag)
	}
	longFlag := p.page([]string{"ls"})
	for _, page := range []string{rootPage, shortFlag.Stdout, longFlag} {
		shown := plainText(page)
		if strings.Contains(shown, "see a summary") || strings.Contains(shown, "see more with") {
			p.failures = append(p.failures, "help flag describes a short page: "+shown)
		}
		if !strings.Contains(shown, "-h, --help") {
			p.failures = append(p.failures, "help flag text missing: "+shown)
		}
	}
	longAbout := plainText("The full task stays in the session's log")
	if !strings.Contains(plainText(shortFlag.Stdout), longAbout) || !strings.Contains(plainText(longFlag), longAbout) {
		p.failures = append(p.failures, "-h and --help are not the same long page")
	}
	if len(p.failures) > 0 {
		t.Fatal(strings.Join(p.failures, "\n"))
	}
}

func TestUsageErrorsNameTheProblemAndTheUsageOnStderrWithExit2AndNoColour(t *testing.T) {
	env := newFactsEnv(t)
	var failures []string
	for _, c := range readParityCases(t) {
		if c.Code == nil || *c.Code != 2 {
			continue
		}
		got := env.run(t, c.Argv...)
		if got.Code != 2 || !strings.Contains(got.Stderr, "sage") || hasEscape(got) {
			failures = append(failures, fmt.Sprintf("%q: exit %d stderr %q", c.Argv, got.Code, got.Stderr))
		}
	}
	if len(failures) > 0 {
		t.Fatal(strings.Join(failures, "\n"))
	}
}

func TestMisspelledCommandGetsASuggestion(t *testing.T) {
	got := newFactsEnv(t).run(t, "sned", "ses_1", "hi")
	if got.Code != 2 || !strings.Contains(got.Stderr, "send") {
		t.Errorf("exit %d stderr %s", got.Code, got.Stderr)
	}
}

func TestCompletionScriptsCarryNoEscapeSequences(t *testing.T) {
	env := newFactsEnv(t)
	for _, shell := range []string{"bash", "zsh", "fish"} {
		got := env.run(t, "completion", shell)
		if got.Code != 0 || hasEscape(got) {
			t.Errorf("%s: exit %d escape %v", shell, got.Code, hasEscape(got))
		}
	}
}

func TestHelpPrintsTheOutputAfterTheUsage(t *testing.T) {
	page := newFactsEnv(t).run(t, "ls", "--help").Stdout
	usage, output := strings.Index(page, "\nUsage:\n"), strings.Index(page, "\nOutput: ")
	if usage < 0 || output < usage {
		t.Fatalf("Usage at %d, Output at %d:\n%s", usage, output, page)
	}
}
