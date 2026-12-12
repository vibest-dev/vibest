package cli

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

func secretCommand() *Command {
	return &Command{
		Name:      "secret",
		About:     "Secrets stored by the user and used by name",
		LongAbout: "Manage secrets agents use by name. read and write call secret.readFile and secret.writeFile, which read and write a file through placeholders",
		Subcommands: []*Command{
			{
				Name:    "ls",
				About:   "Each secret's name and description, never its value, as JSON: {data, cursor}",
				Run:     secretLs,
				Returns: []string{"secret.list"},
			},
			{
				Name:  "has",
				About: "Check that secrets exist, as JSON: each name with true or false (exit 0 only when all do)",
				Args: []*Arg{
					{ID: "names", Help: "Secret names", ValueName: "name", Action: Append, Min: 1, Max: Unbounded, Required: true},
				},
				Run:     secretHas,
				Returns: []string{"SecretPresence"},
			},
			{
				Name:  "get",
				About: "Show a secret's description; --reveal prints the value",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "name", Required: true},
					{ID: "reveal", Long: "reveal", Help: "Print the value (the user only; refused in agent sessions)", Action: SetTrue},
				},
				Run:     secretGet,
				Returns: []string{"SecretInfo"},
			},
			{
				Name:  "set",
				About: "Store a secret, read with echo off or from stdin",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "name", Required: true},
					{ID: "description", Long: "description", Help: "What the secret is for", ValueName: "description"},
				},
				Run:    secretSet,
				Prints: "plain text: a confirmation; the value is read from the terminal or stdin and never printed",
			},
			{
				Name:    "remove",
				About:   "Remove a secret",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "name", Required: true},
				},
				Run:     secretRemoveRun,
				Returns: []string{"Removed"},
			},
			{
				Name:  "import",
				About: "Import the values of a .env file",
				Args: []*Arg{
					{ID: "file", Help: ".env file to import", ValueName: "file", Required: true},
				},
				Run:    secretImport,
				Prints: "plain text: each secret imported or skipped",
			},
			{
				Name:  "read",
				About: "Print a file with stored values shown as <vibest-secret:NAME> placeholders",
				Args: []*Arg{
					{ID: "file", Help: "File to read", ValueName: "file", Required: true},
				},
				Run:    secretRead,
				Prints: "plain text: the file's lines, numbered, with each secret value shown as <vibest-secret:NAME>",
			},
			{
				Name:  "write",
				About: "Write a file, replacing <vibest-secret:NAME> placeholders with stored values",
				Args: []*Arg{
					{ID: "file", Help: "File to write", ValueName: "file", Required: true},
					{ID: "content", Long: "content", Help: "Content with <vibest-secret:NAME> placeholders (default: stdin)", ValueName: "content"},
				},
				Run:     secretWrite,
				Returns: []string{"secret.writeFile"},
			},
		},
	}
}

const minImportLength = 8

func secretLs(m *Matches) int {
	listed, err := requestJSON("GET", "/api/secret", nil)
	if err != nil {
		WriteStderrLine(err.Error())
		return 1
	}
	writeJSONLine(listed)
	return 0
}

func secretHas(m *Matches) int {
	return secretHasRun(m.Values("names"))
}

func secretGet(m *Matches) int {
	name, _ := m.Value("name")
	return finishAuth(secretGetRun(name, m.Flag("reveal")))
}

func secretSet(m *Matches) int {
	name, _ := m.Value("name")
	return finishAuth(secretSetRun(name, m.Optional("description")))
}

func secretRemoveRun(m *Matches) int {
	name, _ := m.Value("name")
	return finishAuth(secretRemove(name))
}

func secretImport(m *Matches) int {
	path, _ := m.Value("file")
	return finishAuth(secretImportRun(path))
}

func secretRead(m *Matches) int {
	path, _ := m.Value("file")
	return finishAuth(secretReadRun(path))
}

func secretWrite(m *Matches) int {
	path, _ := m.Value("file")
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

func secretHasRun(names []string) int {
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
	shown := sock.NewObject()
	for i, name := range names {
		shown.Set(name, found[i])
	}
	writeJSONLine(shown)
	if all {
		return 0
	}
	return 1
}

func secretGetRun(name string, reveal bool) error {
	if !reveal {
		secrets, err := loadSecrets()
		if err != nil {
			return err
		}
		found, ok := findSecret(secrets, name)
		if !ok {
			return errors.New(missingSecret(name))
		}
		WriteStdoutLine(sock.PrettyJSON(found))
		return nil
	}
	if err := refuseToAgent("vibest secret get --reveal", "vibest secret get "+name+" --reveal"); err != nil {
		return err
	}
	revealed, err := requestJSON("GET", secretRoute(name)+"/value", nil)
	if err != nil {
		return err
	}
	WriteStdoutLine(stringAt(revealed, "value"))
	return nil
}

func missingSecret(name string) string {
	return "Secret not found: " + name + ". Ask the user to run in a terminal of their own: vibest secret set " + name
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
	if err := storeSecret(name, value, description); err != nil {
		return err
	}
	WriteStdoutLine("Saved " + name)
	return nil
}

func secretRemove(name string) error {
	if err := refuseToAgent("vibest secret remove", "vibest secret remove "+name); err != nil {
		return err
	}
	if !confirmed("Remove " + name + "?") {
		return errors.New("Cancelled")
	}
	if _, err := requestJSON("DELETE", secretRoute(name), nil); err != nil {
		return err
	}
	writeJSONLine(sock.NewObject().Set("removed", name))
	return nil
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

func numbered(content string) string {
	lines := strings.Split(strings.TrimSuffix(content, "\n"), "\n")
	width := max(len(strconv.Itoa(len(lines))), 6)
	shown := make([]string, len(lines))
	for i, line := range lines {
		number := strconv.Itoa(i + 1)
		shown[i] = strings.Repeat(" ", max(width-len(number), 0)) + number + "\t" + line
	}
	return strings.Join(shown, "\n")
}

func secretReadRun(path string) error {
	resolved, err := absolutePath(path)
	if err != nil {
		return err
	}
	read, err := requestJSON("POST", "/api/secret/file/read", sock.NewObject().Set("path", resolved))
	if err != nil {
		return err
	}
	WriteStdoutLine(numbered(stringAt(read, "content")))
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
	written, err := requestJSON("POST", "/api/secret/file/write", sock.NewObject().Set("path", resolved).Set("content", content))
	if err != nil {
		return err
	}
	restored := uint64(0)
	if number, ok := fieldOrNull(written, "restored").(json.Number); ok {
		if value, err := strconv.ParseUint(string(number), 10, 64); err == nil {
			restored = value
		}
	}
	WriteStdoutLine("Wrote " + path + " (" + strconv.FormatUint(restored, 10) + " secrets restored)")
	return nil
}
