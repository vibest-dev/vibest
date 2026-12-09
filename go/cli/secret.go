package cli

import (
	"errors"
	"io"
	"os"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func secretCommand() *Command {
	return &Command{
		Name:      "secret",
		About:     "Secrets stored by the user and used by name",
		LongAbout: "manage secrets agents use by name",
		Subcommands: []*Command{
			{
				Name:  "has",
				About: "check that secrets exist (exit 0 only when all do)",
				Args: []*Arg{
					{ID: "names", Help: "Secret names", ValueName: "NAMES", Action: Append, Min: 1, Max: Unbounded, Required: true},
					{ID: "format", Long: "format", Help: "Output format", ValueName: "FORMAT", Defaults: []string{"default"}, Choices: []string{"default", "json"}},
				},
				Run: secretHas,
			},
			{
				Name:      "set",
				Operation: api.EndpointSecretSet.ID,
				About:     "store a secret; its value is read with echo off or from stdin",
				Args: []*Arg{
					{ID: "secret", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "secret", Required: true},
					{ID: "description", Long: "description", Help: "What the secret is for", ValueName: "DESCRIPTION"},
				},
				Run: secretSet,
			},
			{
				Name:      "remove",
				Operation: api.EndpointSecretRemove.ID,
				About:     "remove a secret",
				Args: []*Arg{
					{ID: "secret", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "secret", Required: true},
				},
				Run: secretRemoveCommand,
			},
			{
				Name:  "import",
				About: "import the values of a .env file",
				Args: []*Arg{
					{ID: "file", Help: ".env file to import", ValueName: "FILE", Required: true},
				},
				Run: secretImport,
			},
			{
				Name:      "read",
				Operation: api.EndpointSecretRead.ID,
				About:     "a file's content with stored values shown as <vibest-secret:NAME> placeholders, as {content}",
				Args: []*Arg{
					{ID: "path", Help: "File to read; a relative path is taken from here", ValueName: "path", Required: true},
				},
				Run: secretRead,
			},
			{
				Name:      "write",
				Operation: api.EndpointSecretWrite.ID,
				About:     "write a file, replacing <vibest-secret:NAME> placeholders with stored values, and print {restored}",
				Args: []*Arg{
					{ID: "path", Help: "File to write; a relative path is taken from here", ValueName: "path", Required: true},
					{ID: "content", Long: "content", Help: "Content with <vibest-secret:NAME> placeholders (default: stdin)", ValueName: "CONTENT"},
				},
				Run: secretWrite,
			},
		},
	}
}

const minImportLength = 8

func secretHas(m *Matches) int {
	format, _ := m.Value("format")
	return secretHasRun(m.Values("names"), format == "json")
}

func secretSet(m *Matches) int {
	name, _ := m.Value("secret")
	return finishAuth(secretSetRun(name, m.Optional("description")))
}

func secretRemoveCommand(m *Matches) int {
	name, _ := m.Value("secret")
	return finishAuth(secretRemove(name))
}

func secretImport(m *Matches) int {
	path, _ := m.Value("file")
	return finishAuth(secretImportRun(path))
}

func secretRead(m *Matches) int {
	path, _ := m.Value("path")
	return finishAuth(secretReadRun(path))
}

func secretWrite(m *Matches) int {
	path, _ := m.Value("path")
	return finishAuth(secretWriteRun(path, m.Optional("content")))
}

func secretRoute(name string) string {
	return "/api/secret/" + sock.EncodeURIComponent(name)
}

func loadSecrets() ([]any, error) {
	listed, err := requestJSON("GET", "/api/secret", nil)
	if err != nil {
		return nil, err
	}
	return arrayAt(listed, "data"), nil
}

func findSecret(secrets []any, name string) (any, bool) {
	for _, secret := range secrets {
		if stringAt(secret, "name") == name {
			return secret, true
		}
	}
	return nil, false
}

func secretHasRun(names []string, asJSON bool) int {
	secrets, err := loadSecrets()
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	found := make([]bool, len(names))
	all := true
	for i, name := range names {
		_, found[i] = findSecret(secrets, name)
		all = all && found[i]
	}
	switch {
	case asJSON:
		shown := sock.NewObject()
		for i, name := range names {
			shown.Set(name, found[i])
		}
		WriteStdoutLine(sock.PrettyJSON(shown))
	case len(names) == 1:
		WriteStdoutLine(strconv.FormatBool(found[0]))
	default:
		for i, name := range names {
			WriteStdoutLine(name + " " + strconv.FormatBool(found[i]))
		}
	}
	if all {
		return 0
	}
	return 1
}

func readStdinText() (string, error) {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		return "", errors.New(sock.OSErrorText(err))
	}
	if !utf8.Valid(data) {
		return "", errors.New("stream did not contain valid UTF-8")
	}
	return string(data), nil
}

func readSecretValue(name string) (string, error) {
	if isTerminal(os.Stdin.Fd()) {
		return readSecret("Value for " + name)
	}
	value, err := readStdinText()
	if err != nil {
		return "", errors.New("Could not read the value from stdin: " + err.Error())
	}
	value = strings.TrimRight(value, "\r\n")
	if value == "" {
		return "", errors.New("No value on stdin")
	}
	return value, nil
}

func confirmed(prompt string) bool {
	return !isInteractive() || askConfirm(prompt, false)
}

func storeSecret(name, value string, description *string) error {
	body := sock.NewObject().Set("value", value)
	if description != nil {
		body.Set("description", *description)
	}
	_, err := requestJSON("PUT", secretRoute(name), body)
	return err
}

func secretSetRun(name string, description *string) error {
	if err := refuseToAgent("vibest secret set", commandLine("vibest secret set", &name)); err != nil {
		return err
	}
	secrets, err := loadSecrets()
	if err != nil {
		return err
	}
	_, exists := findSecret(secrets, name)
	value, err := readSecretValue(name)
	if err != nil {
		return err
	}
	if exists && !confirmed("Overwrite the value of "+name+"?") {
		return errors.New("Cancelled")
	}
	return storeSecret(name, value, description)
}

func secretRemove(name string) error {
	if err := refuseToAgent("vibest secret remove", "vibest secret remove "+name); err != nil {
		return err
	}
	if !confirmed("Remove " + name + "?") {
		return errors.New("Cancelled")
	}
	_, err := requestJSON("DELETE", secretRoute(name), nil)
	return err
}

type envEntry struct {
	name, value string
}

func envName(key string) string {
	return strings.ReplaceAll(lowerASCII(key), "_", "-")
}

func unquote(value string) string {
	value = strings.TrimSpace(value)
	for _, quote := range []string{"\"", "'"} {
		if rest, ok := strings.CutPrefix(value, quote); ok {
			if inner, ok := strings.CutSuffix(rest, quote); ok {
				return inner
			}
		}
	}
	return value
}

func parseDotEnv(content string) []envEntry {
	var entries []envEntry
	for _, line := range strings.Split(strings.TrimSuffix(content, "\n"), "\n") {
		line = strings.TrimSpace(strings.TrimSuffix(line, "\r"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		entries = append(entries, envEntry{envName(strings.TrimSpace(key)), unquote(value)})
	}
	return entries
}

func readTextFile(path string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New(sock.OSErrorText(err))
	}
	if !utf8.Valid(data) {
		return "", errors.New("stream did not contain valid UTF-8")
	}
	return string(data), nil
}

func secretImportRun(path string) error {
	if err := refuseToAgent("vibest secret import", "vibest secret import "+path); err != nil {
		return err
	}
	content, err := readTextFile(path)
	if err != nil {
		return errors.New("Could not read " + path + ": " + err.Error())
	}
	var kept []envEntry
	for _, entry := range parseDotEnv(content) {
		if utf8.RuneCountInString(entry.value) >= minImportLength {
			kept = append(kept, entry)
		} else {
			WriteStdoutLine("Skip " + entry.name + " (shorter than " + strconv.Itoa(minImportLength) + " characters)")
		}
	}
	if len(kept) == 0 {
		WriteStdoutLine("Nothing to import")
		return nil
	}
	for _, entry := range kept {
		WriteStdoutLine("Import " + entry.name)
	}
	if !confirmed("Import " + strconv.Itoa(len(kept)) + " secrets?") {
		return errors.New("Cancelled")
	}
	for _, entry := range kept {
		if err := storeSecret(entry.name, entry.value, nil); err != nil {
			return err
		}
	}
	WriteStdoutLine("Imported " + strconv.Itoa(len(kept)) + " secrets")
	return nil
}

func absolutePath(path string) (string, error) {
	if path == "" {
		return "", errors.New("Could not resolve " + path + ": cannot make an empty path absolute")
	}
	base := ""
	switch {
	case strings.HasPrefix(path, "//") && !strings.HasPrefix(path, "///"):
		base = "//"
	case strings.HasPrefix(path, "/"):
		base = "/"
	default:
		cwd, err := syscall.Getwd()
		if err != nil {
			return "", errors.New("Could not resolve " + path + ": " + sock.OSErrorText(err))
		}
		base = cwd
	}
	resolved := base
	for _, part := range strings.Split(path, "/") {
		if part == "" || part == "." {
			continue
		}
		if !strings.HasSuffix(resolved, "/") {
			resolved += "/"
		}
		resolved += part
	}
	if strings.HasSuffix(path, "/") && !strings.HasSuffix(resolved, "/") {
		resolved += "/"
	}
	return resolved, nil
}

func secretReadRun(path string) error {
	resolved, err := absolutePath(path)
	if err != nil {
		return err
	}
	read, err := requestJSON("POST", "/api/secret/read", sock.NewObject().Set("path", resolved))
	if err != nil {
		return err
	}
	writeJSONLine(read)
	return nil
}

func secretWriteRun(path string, given *string) error {
	var content string
	switch {
	case given != nil:
		content = *given
	case !isTerminal(os.Stdin.Fd()):
		read, err := readStdinText()
		if err != nil {
			return errors.New("Could not read the content from stdin: " + err.Error())
		}
		content = read
	default:
		return errors.New("Provide the content with --content or on stdin")
	}
	resolved, err := absolutePath(path)
	if err != nil {
		return err
	}
	written, err := requestJSON("POST", "/api/secret/write", sock.NewObject().Set("path", resolved).Set("content", content))
	if err != nil {
		return err
	}
	writeJSONLine(written)
	return nil
}
