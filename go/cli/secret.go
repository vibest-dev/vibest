package cli

import (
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
				About:   "Each secret's name and description, never its value",
				Run:     secretLs,
				Returns: []string{"secret.list"},
			},
			{
				Name:  "has",
				About: "Check that secrets exist; exit 1 with SecretNotFound naming the missing ones",
				Args: []*Arg{
					{ID: "names", Help: "Secret names", ValueName: "name", Action: Append, Min: 1, Max: Unbounded, Required: true},
				},
				Run:    secretHas,
				Prints: "nothing; the exit status is the answer",
			},
			{
				Name:  "get",
				About: "Show a secret's description; --reveal prints the value",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "name", Required: true},
					{ID: "reveal", Long: "reveal", Help: "Print the value (the user only; refused in agent sessions)", Action: SetTrue},
				},
				Run:     secretGet,
				Returns: []string{"secret.get"},
				Prints:  "with --reveal, the value alone as plain text",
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
				Run:    secretRemoveRun,
				Prints: "nothing; exit status 0 means it was removed",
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
	return executeAnswer(m, "GET", "/api/secret", nil)
}

func secretHas(m *Matches) int {
	return secretHasRun(m, m.Values("names"))
}

func secretGet(m *Matches) int {
	name, _ := m.Value("name")
	return exitWith(secretGetRun(m, name, m.Flag("reveal")))
}

func secretSet(m *Matches) int {
	name, _ := m.Value("name")
	return exitWith(secretSetRun(m, name, m.Optional("description")))
}

func secretRemoveRun(m *Matches) int {
	name, _ := m.Value("name")
	return exitWith(secretRemove(m, name))
}

func secretImport(m *Matches) int {
	path, _ := m.Value("file")
	return exitWith(secretImportRun(m, path))
}

func secretRead(m *Matches) int {
	path, _ := m.Value("file")
	return exitWith(secretReadRun(m, path))
}

func secretWrite(m *Matches) int {
	path, _ := m.Value("file")
	return exitWith(secretWriteRun(m, path, m.Optional("content")))
}

func secretRoute(name string) string {
	return "/api/secret/" + sock.EncodeURIComponent(name)
}

func loadSecrets(m *Matches) ([]any, error) {
	listed, err := requestJSON(m, "GET", "/api/secret", nil)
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

func secretHasRun(m *Matches, names []string) int {
	secrets, err := loadSecrets(m)
	if err != nil {
		return exitWith(err)
	}
	var missing []string
	for _, name := range names {
		if _, found := findSecret(secrets, name); !found {
			missing = append(missing, name)
		}
	}
	if len(missing) == 0 {
		return 0
	}
	return exitWith(failure("SecretNotFound", "no secret named "+strings.Join(missing, ", ")))
}

func secretGetRun(m *Matches, name string, reveal bool) error {
	if !reveal {
		_, err := printAnswered(answerOn(m, nil, "GET", secretRoute(name), nil))
		return err
	}
	if err := refuseToAgent("vibest secret get --reveal", "vibest secret get "+name+" --reveal"); err != nil {
		return err
	}
	revealed, err := requestJSON(m, "GET", secretRoute(name)+"/value", nil)
	if err != nil {
		return err
	}
	WriteStdoutLine(stringAt(revealed, "value"))
	return nil
}

func readStdinText() (string, error) {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		return "", errors.New(sock.OSErrorText(err))
	}
	if !utf8.Valid(data) {
		return "", failure("InvalidInput", "the input is not valid UTF-8")
	}
	return string(data), nil
}

func readSecretValue(name string) (string, error) {
	if isTerminal(os.Stdin.Fd()) {
		return readSecret("Value for " + name)
	}
	value, err := readStdinText()
	if err != nil {
		return "", failure("StdinReadFailed", err.Error())
	}
	value = strings.TrimRight(value, "\r\n")
	if value == "" {
		return "", failure("InvalidInput", "no value on stdin")
	}
	return value, nil
}

func confirmed(prompt string) bool {
	return !isInteractive() || askConfirm(prompt, false)
}

func storeSecret(m *Matches, name, value string, description *string) error {
	body := sock.NewObject().Set("value", value)
	if description != nil {
		body.Set("description", *description)
	}
	_, err := requestJSON(m, "PUT", secretRoute(name), body)
	return err
}

func secretSetRun(m *Matches, name string, description *string) error {
	if err := refuseToAgent("vibest secret set", commandLine("vibest secret set", &name)); err != nil {
		return err
	}
	secrets, err := loadSecrets(m)
	if err != nil {
		return err
	}
	_, exists := findSecret(secrets, name)
	value, err := readSecretValue(name)
	if err != nil {
		return err
	}
	if exists && !confirmed("Overwrite the value of "+name+"?") {
		return errCancelled
	}
	if err := storeSecret(m, name, value, description); err != nil {
		return err
	}
	return nil
}

func secretRemove(m *Matches, name string) error {
	if err := refuseToAgent("vibest secret remove", "vibest secret remove "+name); err != nil {
		return err
	}
	if !confirmed("Remove " + name + "?") {
		return errCancelled
	}
	_, err := requestJSON(m, "DELETE", secretRoute(name), nil)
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
		return "", failure("InvalidInput", "the input is not valid UTF-8")
	}
	return string(data), nil
}

func secretImportRun(m *Matches, path string) error {
	if err := refuseToAgent("vibest secret import", "vibest secret import "+path); err != nil {
		return err
	}
	content, err := readTextFile(path)
	if err != nil {
		return failure("FileReadFailed", "cannot read "+path+": "+err.Error())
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
		return errCancelled
	}
	for _, entry := range kept {
		if err := storeSecret(m, entry.name, entry.value, nil); err != nil {
			return err
		}
	}
	WriteStdoutLine("Imported " + strconv.Itoa(len(kept)) + " secrets")
	return nil
}

func absolutePath(path string) (string, error) {
	if path == "" {
		return "", failure("InvalidInput", "cannot make an empty path absolute")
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
			return "", failure("InvalidInput", "cannot resolve "+path+": "+sock.OSErrorText(err))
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

func secretReadRun(m *Matches, path string) error {
	resolved, err := absolutePath(path)
	if err != nil {
		return err
	}
	read, err := requestJSON(m, "POST", "/api/secret/file/read", sock.NewObject().Set("path", resolved))
	if err != nil {
		return err
	}
	WriteStdoutLine(numbered(stringAt(read, "content")))
	return nil
}

func secretWriteRun(m *Matches, path string, given *string) error {
	var content string
	switch {
	case given != nil:
		content = *given
	case !isTerminal(os.Stdin.Fd()):
		read, err := readStdinText()
		if err != nil {
			return failure("StdinReadFailed", err.Error())
		}
		content = read
	default:
		return failure("InvalidInput", "give the content with --content or on stdin")
	}
	resolved, err := absolutePath(path)
	if err != nil {
		return err
	}
	_, err = printAnswered(answerOn(m, nil, "POST", "/api/secret/file/write", sock.NewObject().Set("path", resolved).Set("content", content)))
	return err
}
