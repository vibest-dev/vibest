package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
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
	env := []string{"PATH=/usr/bin:/bin", "HOME=" + f.home, "VIBEST_HOME=" + filepath.Join(f.home, "vibest"), "VIBEST_SERVER_EXEC=" + filepath.Join(f.home, "no-vibestd"), "TERM=xterm-256color"}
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

var runFlags = []string{"--title", "--provider", "--model", "--env", "--worktree", "--split", "--runtime", "--machine", "--project", "--agent", "--file", "--from", "--to", "--with", "--issue", "--session"}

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
		schemas := object(object(object(root["openapi"])["components"])["schemas"])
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
		out = append(out, field{text(object(parameter)["name"]), object(object(parameter)["schema"])})
	}
	body := root.resolve(object(object(object(object(operation["requestBody"])["content"])["application/json"])["schema"]))
	properties := object(body["properties"])
	names := make([]string, 0, len(properties))
	for name := range properties {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		if name != "request" {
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
	for _, methods := range object(object(root["openapi"])["paths"]) {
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
		if !strings.Contains(shown, "print help") {
			p.failures = append(p.failures, "help flag text missing: "+shown)
		}
	}
	longAbout := plainText("vibest result has the full task")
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
		if got.Code != 2 || !strings.Contains(got.Stderr, "\nUsage: ") || hasEscape(got) {
			failures = append(failures, fmt.Sprintf("%q: exit %d stderr %q", c.Argv, got.Code, got.Stderr))
		}
	}
	if len(failures) > 0 {
		t.Fatal(strings.Join(failures, "\n"))
	}
}

func TestMisspelledCommandsAndFlagsGetASuggestion(t *testing.T) {
	env := newFactsEnv(t)
	cases := []struct {
		argv       []string
		suggestion string
	}{
		{[]string{"sned", "ses_1", "hi"}, "'send'"},
		{[]string{"skill", "list"}, "'ls'"},
		{[]string{"ls", "--al"}, "'--all'"},
		{[]string{"run", "--titel", "x", "hi"}, "'--title'"},
	}
	for _, c := range cases {
		got := env.run(t, c.argv...)
		if got.Code != 2 || !strings.Contains(got.Stderr, c.suggestion) {
			t.Errorf("%q: exit %d stderr %s", c.argv, got.Code, got.Stderr)
		}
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

const bashCandidates = `
source "$1"
while IFS= read -r line; do
  COMP_LINE="$line"; COMP_POINT=${#line}
  read -ra COMP_WORDS <<< "$line"
  [[ "$line" == *" " ]] && COMP_WORDS+=("")
  COMP_CWORD=$(( ${#COMP_WORDS[@]} - 1 ))
  COMPREPLY=()
  _vibest vibest "${COMP_WORDS[COMP_CWORD]}" "${COMP_WORDS[COMP_CWORD-1]}" 2>/dev/null
  printf '%s|%s\n' "$line" "$(printf '%s\n' "${COMPREPLY[@]}" | sort -u | tr '\n' ' ')"
done
`

func TestBashCompletionOffersTheCandidatesHalfOffered(t *testing.T) {
	env := newFactsEnv(t)
	script := filepath.Join(env.home, "vibest.bash")
	driver := filepath.Join(env.home, "candidates.sh")
	if err := os.WriteFile(script, []byte(env.run(t, "completion", "bash").Stdout), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(driver, []byte(bashCandidates), 0o644); err != nil {
		t.Fatal(err)
	}
	expected := [][2]string{
		{"vibest ls --all --a", " "},
		{"vibest ls --", "--all --issue --no-all "},
		{"vibest ls --all --", "--issue "},
		{"vibest ls -a --no-", " "},
		{"vibest issue ls --status ", "backlog blocked canceled done in_progress in_review todo "},
		{"vibest issue update I-1 --add-session x --add-", "--add-artifact --add-session "},
		{"vibest automation r", "remove resume rm run-now "},
		{"vibest ls ", " "},
		{"vibest run --title ", " "},
	}
	var lines strings.Builder
	for _, pair := range expected {
		lines.WriteString(pair[0] + "\n")
	}
	cmd := exec.Command("bash", driver, script)
	cmd.Stdin = strings.NewReader(lines.String())
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var got [][2]string
	for _, line := range strings.Split(string(out), "\n") {
		if before, after, ok := strings.Cut(line, "|"); ok {
			got = append(got, [2]string{before, after})
		}
	}
	if !slices.Equal(got, expected) {
		t.Fatalf("want %q\ngot  %q", expected, got)
	}
}
