package cli

import (
	"errors"
	"io"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

func secretCommand() *Command {
	return &Command{
		Name:      "secret",
		About:     "Secrets stored by the user and used by name",
		LongAbout: "Store secrets agents use by name. Only the user runs these; reading, listing and removing go through vibest api (secret.list, secret.reveal, secret.read, secret.write, secret.remove)",
		Subcommands: []*Command{
			{
				Name:  "set",
				About: "store a secret, read with echo off or from stdin",
				Args: []*Arg{
					{ID: "name", Help: "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)", ValueName: "NAME", Required: true},
					{ID: "description", Long: "description", Help: "What the secret is for", ValueName: "DESCRIPTION"},
				},
				Run: secretSet,
			},
			{
				Name:  "import",
				About: "import the values of a .env file",
				Args: []*Arg{
					{ID: "file", Help: ".env file to import", ValueName: "FILE", Required: true},
				},
				Run: secretImport,
			},
		},
	}
}

const minImportLength = 8

func secretSet(m *Matches) int {
	name, _ := m.Value("name")
	return finishAuth(secretSetRun(name, m.Optional("description")))
}

func secretImport(m *Matches) int {
	path, _ := m.Value("file")
	return finishAuth(secretImportRun(path))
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
