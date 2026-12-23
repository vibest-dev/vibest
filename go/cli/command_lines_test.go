package cli

import (
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

var (
	codeSpan       = regexp.MustCompile("`(?:\\$ )?(vibest(?: [^`\n]*)?)`")
	fencedBlock    = regexp.MustCompile("(?ms)^[ \\t]*```([a-z]*)\\n(.*?)^[ \\t]*```")
	fencedCommand  = regexp.MustCompile("(?m)^\\s*(?:\\$ )?(vibest(?: .*)?)$")
	argvArray      = regexp.MustCompile(`\b(?:vibest|ok|okA|okB|okViaEntry|viaEntry|onA|onB)\(\s*\[\s*"[a-z]+"(?:\s*,\s*(?:"(?:[^"\\]|\\.)*"|\x60[^\x60]*\x60|[A-Za-z_$][\w.$]*(?:\[[^\]]*\])?))*\s*,?\s*\]`)
	argvElement    = regexp.MustCompile(`"((?:[^"\\]|\\.)*)"|\x60[^\x60]*\x60|[A-Za-z_$][\w.$]*(?:\[[^\]]*\])?`)
	runObject      = regexp.MustCompile(`\b(?:runId\(\s*w,\s*|runArgs\(\s*)\{`)
	runHarness     = regexp.MustCompile(`\bharness: "([^"]+)"`)
	runObjectFlags = regexp.MustCompile(`\bflags: \[((?:[^\[\]]|\[[^\]]*\])*)\]`)
	quotedString   = regexp.MustCompile(`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`)
	escapedSpan    = regexp.MustCompile("\\\\`(vibest(?: [^`\n]*?)?)\\\\`")
	proseCommand   = regexp.MustCompile(`(?:^|[^\w./-])(vibest(?: [^ ]+)+)`)
	interpolation  = regexp.MustCompile(`\$\{[^}]*\}`)
	lineComment    = regexp.MustCompile(`\s+#\s.*$|\s{3,}.*$`)
)

var refusedOnPurpose = []string{"auth export", "mcp auth start linear"}

var commandLineSources = []string{"skills", "docs/features", "docs/testing", "README.md", "README.zh-CN.md", "packages", "e2e/src", "apps"}

func TestTheCommandLineCheckTellsRealLinesFromBrokenOnes(t *testing.T) {
	for line, broken := range map[string]bool{
		"vibest issue nosuch":                                        true,
		"vibest ls --nosuch":                                         true,
		"vibest run --harness pi two words":                          true,
		"vibest mcp get fs --events --skills":                        true,
		"vibest ls --stopped":                                        false,
		"vibest send <id> -- 'hi'":                                   false,
		"vibest run --agent":                                         false,
		"vibest send":                                                false,
		"vibest api <group>":                                         false,
		"vibest mcp exec [--server <s1> ...]":                        false,
		"vibest mcp exec [--nosuch <s1> ...]":                        true,
		"vibest api vcs.get --location[project] <location[project]>": false,
		"vibest attention open '<s>' --ui <file|->":                  false,
	} {
		if got := commandLineProblem(line, false); (got != "") != broken {
			t.Errorf("%s: got %q", line, got)
		}
	}
	for line, broken := range map[string]bool{
		"vibest harness models lists the models": false,
		"vibest run --nosuch to it":              true,
		"vibest is missing there":                false,
	} {
		if got := commandLineProblem(line, true); (got != "") != broken {
			t.Errorf("prose %s: got %q", line, got)
		}
	}
}

func TestTheE2ECallCheckReadsTheRunHelperAndExactArgv(t *testing.T) {
	for source, broken := range map[string]bool{
		`runId(w, { harness: "pi", flags: ["--env", env], prompt: ask("x") })`: false,
		`runId(w, { harness: "pi", flags: ["--nosuch"], prompt: ask("x") })`:   true,
		`w.viaEntry(runArgs({ harness: "pi", prompt: "x" }))`:                  false,
		`w.ok(["run", "pi", "--", "x"])`:                                       true,
		`w.ok(["send", id])`:                                                   true,
		`w.ok(["send", id, "--", "hi"])`:                                       false,
	} {
		calls := argvArrays(source)
		if len(calls) != 1 {
			t.Errorf("%s: found %q", source, calls)
			continue
		}
		if got := exactProblem(calls[0]); (got != "") != broken {
			t.Errorf("%s: got %q", source, got)
		}
	}
}

func TestEveryWrittenCommandLineParses(t *testing.T) {
	root := filepath.Join("..", "..")
	checked := 0
	check := func(where, line string, prose bool) {
		checked++
		if problem := commandLineProblem(line, prose); problem != "" {
			t.Errorf("%s: %s: %s", where, line, problem)
		}
	}
	for _, source := range commandLineSources {
		_ = filepath.WalkDir(filepath.Join(root, source), func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			name := entry.Name()
			if entry.IsDir() {
				if name == "node_modules" || name == "dist" || name == "test" || name == "evidence" || strings.HasPrefix(name, ".") {
					return filepath.SkipDir
				}
				return nil
			}
			markdown := strings.HasSuffix(name, ".md")
			if !markdown && (!strings.HasSuffix(name, ".ts") || strings.HasSuffix(name, ".test.ts")) {
				return nil
			}
			data, err := os.ReadFile(path)
			if err != nil {
				t.Error(err)
				return nil
			}
			rel, _ := filepath.Rel(root, path)
			lines := sourceCommandLines(string(data))
			if markdown {
				lines = markdownCommandLines(string(data))
			}
			for _, line := range lines {
				check(rel, line, false)
			}
			if strings.HasPrefix(rel, "e2e") {
				for _, argv := range argvArrays(string(data)) {
					checked++
					if slices.Contains(refusedOnPurpose, strings.Join(argv, " ")) {
						continue
					}
					if problem := exactProblem(argv); problem != "" {
						t.Errorf("%s: %q: %s", rel, argv, problem)
					}
				}
			}
			return nil
		})
	}
	for _, text := range helpTexts(rootCommand()) {
		for _, match := range codeSpan.FindAllStringSubmatch(text, -1) {
			check("help text", match[1], false)
		}
		for _, match := range proseCommand.FindAllStringSubmatch(codeSpan.ReplaceAllString(text, ""), -1) {
			check("help text", match[1], true)
		}
	}
	if checked < 500 {
		t.Fatalf("only %d command lines found; the extraction is broken", checked)
	}
}

var keyList = regexp.MustCompile(`\{ ?\w+(, \w+)+ ?\}|as JSON: \w+, `)

func TestHelpLeavesTheOutputShapeToTheGeneratedType(t *testing.T) {
	for _, text := range helpTexts(rootCommand()) {
		if found := keyList.FindString(text); found != "" {
			t.Errorf("help text lists output keys by hand (%s): %s", found, text)
		}
	}
}

func markdownCommandLines(text string) []string {
	var lines []string
	for _, match := range codeSpan.FindAllStringSubmatch(text, -1) {
		lines = append(lines, match[1])
	}
	for _, block := range fencedBlock.FindAllStringSubmatch(text, -1) {
		if !slices.Contains([]string{"", "sh", "bash", "shell", "console", "zsh"}, block[1]) {
			continue
		}
		for _, match := range fencedCommand.FindAllStringSubmatch(block[2], -1) {
			lines = append(lines, lineComment.ReplaceAllString(match[1], ""))
		}
	}
	return lines
}

func sourceCommandLines(text string) []string {
	var lines []string
	for _, match := range escapedSpan.FindAllStringSubmatch(text, -1) {
		lines = append(lines, match[1])
	}
	for _, quoted := range quotedString.FindAllString(strings.ReplaceAll(text, "\\`", "`"), -1) {
		for _, match := range codeSpan.FindAllStringSubmatch(quoted, -1) {
			lines = append(lines, match[1])
		}
	}
	return lines
}

func runObjects(text string) [][]string {
	var found [][]string
	for _, start := range runObject.FindAllStringIndex(text, -1) {
		open := start[1] - 1
		depth, end := 0, -1
		for i := open; i < len(text) && end < 0; i++ {
			switch text[i] {
			case '{':
				depth++
			case '}':
				depth--
				if depth == 0 {
					end = i
				}
			}
		}
		object := text[open:end]
		argv := []string{"run"}
		if harness := runHarness.FindStringSubmatch(object); harness != nil {
			argv = append(argv, "--harness", harness[1])
		}
		if flags := runObjectFlags.FindStringSubmatch(object); flags != nil {
			if strings.Contains(flags[1], "...") {
				continue
			}
			argv = append(argv, elementWords(flags[1])...)
		}
		found = append(found, append(argv, "--", "X"))
	}
	return found
}

func elementWords(list string) []string {
	var words []string
	for _, element := range argvElement.FindAllStringSubmatch(list, -1) {
		if strings.HasPrefix(element[0], "\"") {
			words = append(words, element[1])
		} else {
			words = append(words, "X")
		}
	}
	return words
}

func argvArrays(text string) [][]string {
	found := runObjects(text)
	for _, array := range argvArray.FindAllString(text, -1) {
		var argv []string
		_, array, _ = strings.Cut(array, "[")
		found = append(found, append(argv, elementWords(array)...))
	}
	return found
}

func helpTexts(command *Command) []string {
	texts := []string{command.About, command.LongAbout, command.AfterHelp}
	for _, arg := range command.Args {
		texts = append(texts, arg.Help)
	}
	for _, sub := range command.Subcommands {
		texts = append(texts, helpTexts(sub)...)
	}
	if command.Name == "vibest" {
		for _, endpoint := range Endpoints {
			texts = append(texts, endpoint.Brief, endpoint.About)
			for _, param := range endpoint.Params {
				texts = append(texts, param.Help)
			}
		}
	}
	return texts
}

func commandLineProblem(line string, prose bool) string {
	problem := wordsProblem(commandWords(interpolation.ReplaceAllString(line, "X")), prose)
	if problem != "" && interpolation.MatchString(line) && wordsProblem(commandWords(interpolation.ReplaceAllString(line, "")), prose) == "" {
		return ""
	}
	return problem
}

func commandWords(line string) []string {
	var words []string
	for _, word := range shellWords(strings.TrimPrefix(line, "vibest")) {
		if word == "|" || word == "||" || word == "&&" || word == ";" || word == ")" || word == "#" || strings.HasPrefix(word, ">") || strings.HasPrefix(word, "2>") || strings.HasPrefix(word, "<<") {
			break
		}
		words = append(words, word)
	}
	return words
}

func shellWords(line string) []string {
	var words []string
	var current strings.Builder
	quote, depth, started := rune(0), 0, false
	for _, r := range line {
		switch {
		case quote != 0 && r == quote:
			quote = 0
		case quote != 0:
			current.WriteRune(r)
		case r == '\'' || r == '"':
			quote, started = r, true
		case r == '<':
			depth++
			current.WriteRune(r)
			started = true
		case r == '>' && depth > 0:
			depth--
			current.WriteRune(r)
		case (r == ' ' || r == '\t') && depth == 0:
			if started {
				words = append(words, current.String())
				current.Reset()
				started = false
			}
		default:
			current.WriteRune(r)
			started = true
		}
	}
	if started {
		words = append(words, current.String())
	}
	return words
}

func isPlaceholder(word string) bool {
	return strings.HasPrefix(word, "<") && strings.HasSuffix(word, ">")
}

func isSynopsis(words []string) bool {
	for _, word := range words {
		if isPlaceholder(word) {
			continue
		}
		if strings.ContainsAny(word, "[]|") || strings.Contains(word, "...") || strings.Contains(word, "…") {
			return true
		}
	}
	return false
}

func commandTree() *cobra.Command {
	spec := rootCommand()
	loosen(spec)
	code := 0
	root := toCobra(spec, nil, &code)
	root.Version = Version
	root.SetOut(io.Discard)
	root.SetErr(io.Discard)
	return root
}

func wordsProblem(words []string, prose bool) string {
	root := commandTree()
	found, rest, err := root.Find(words)
	if err != nil {
		if prose {
			return ""
		}
		return parseFailure(err)
	}
	if prose {
		return proseProblem(found, rest)
	}
	if isSynopsis(rest) {
		return flagsProblem(found, rest)
	}
	root.SetArgs(words)
	return parseFailure(root.Execute())
}

func exactProblem(argv []string) string {
	root := commandTree()
	root.SetArgs(argv)
	if err := root.Execute(); err != nil {
		message, _, _ := strings.Cut(err.Error(), "\n")
		return message
	}
	return ""
}

func parseFailure(err error) string {
	if err == nil {
		return ""
	}
	message, _, _ := strings.Cut(err.Error(), "\n")
	for _, mention := range []string{"unknown command \"<", "flag needs an argument", "missing ", "required flag", "vibest "} {
		if strings.HasPrefix(message, mention) {
			return ""
		}
	}
	return message
}

func unbracketed(word string) string {
	word = strings.TrimLeft(word, "[")
	for strings.HasSuffix(word, "]") && strings.Count(word, "]") > strings.Count(word, "[") {
		word = strings.TrimSuffix(word, "]")
	}
	return word
}

func flagsProblem(command *cobra.Command, words []string) string {
	for _, word := range words {
		if isPlaceholder(unbracketed(word)) {
			continue
		}
		for _, part := range strings.Split(unbracketed(word), "|") {
			part = unbracketed(part)
			if !strings.HasPrefix(part, "-") || part == "-" || part == "--" {
				continue
			}
			name, _, _ := strings.Cut(part, "=")
			if !knowsFlag(command, name) {
				return "unknown flag: " + name
			}
		}
	}
	return ""
}

func knowsFlag(command *cobra.Command, name string) bool {
	if long, ok := strings.CutPrefix(name, "--"); ok {
		return command.Flags().Lookup(long) != nil || command.InheritedFlags().Lookup(long) != nil || long == "help" || long == "version" && !command.HasParent()
	}
	short := strings.TrimPrefix(name, "-")
	return len(short) == 1 && (command.Flags().ShorthandLookup(short) != nil || command.InheritedFlags().ShorthandLookup(short) != nil || short == "h")
}

func proseProblem(command *cobra.Command, rest []string) string {
	if !command.HasParent() || command.HasSubCommands() || command.Runnable() && len(rest) > 0 && (isPlaceholder(rest[0]) || strings.HasPrefix(rest[0], "-")) {
		var flags []string
		for _, word := range rest {
			if !strings.HasPrefix(word, "-") && !isPlaceholder(word) {
				break
			}
			if strings.HasPrefix(word, "-") {
				flags = append(flags, strings.TrimRight(word, ".,;:)"))
			}
		}
		return flagsProblem(command, flags)
	}
	return ""
}

func loosen(command *Command) {
	command.Check = nil
	if command.Run != nil {
		command.Run = func(*Matches) int { return 0 }
	}
	for _, arg := range command.Args {
		arg.Choices, arg.Validate, arg.Environments = nil, nil, nil
	}
	for _, sub := range command.Subcommands {
		loosen(sub)
	}
}
