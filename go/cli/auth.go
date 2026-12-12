package cli

import (
	"bufio"
	"errors"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

func authCommand() *Command {
	return &Command{
		Name:      "auth",
		About:     "Model provider integrations and saved keys",
		LongAbout: "Manage model provider integrations and the credentials saved for them. login calls integration.connectKey or integration.connectOAuth, remove calls credential.remove and activate calls credential.activate",
		Subcommands: []*Command{
			{
				Name:    "ls",
				About:   "Each integration with its methods and connections",
				Run:     authLs,
				Returns: []string{"integration.list"},
			},
			{
				Name:  "login",
				About: "Connect an integration",
				Args: []*Arg{
					{ID: "target", Help: "The integration: its id or name", ValueName: "integration"},
					{ID: "method", Long: "method", Help: "Authentication method id", ValueName: "method"},
					{ID: "answers", Long: "answer", Help: "Provider form answer (key=value; repeat for multiple fields)", ValueName: "key=value", Action: Append},
				},
				Run:    authLogin,
				Prints: "plain text: the sign-in steps, asked in this terminal",
			},
			{
				Name:    "remove",
				About:   "Remove a saved account",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "target", Help: "The integration: its id or name", ValueName: "integration"},
					{ID: "credential", Help: "The credential: its id or label (opens an account picker when omitted)", ValueName: "credential"},
				},
				Run:    authRemove,
				Prints: "plain text: what was removed",
			},
			{
				Name:  "activate",
				About: "Make a saved account the active one for its integration",
				Args: []*Arg{
					{ID: "target", Help: "The integration: its id or name", ValueName: "integration"},
					{ID: "credential", Help: "The credential: its id or label (opens an account picker when omitted)", ValueName: "credential"},
				},
				Run:    authActivate,
				Prints: "plain text: which credential is now active",
			},
		},
	}
}

func authLs(m *Matches) int {
	return executeAnswerOn(m, nil, "GET", "/api/integration", nil)
}

func authLogin(m *Matches) int {
	return exitWith(login(m, m.Optional("target"), m.Optional("method"), m.Values("answers")))
}

func authRemove(m *Matches) int {
	return exitWith(account(m, removeAccount, m.Optional("target"), m.Optional("credential")))
}

func authActivate(m *Matches) int {
	return exitWith(account(m, activateAccount, m.Optional("target"), m.Optional("credential")))
}

func stringAt(value any, key string) string {
	object, ok := value.(*sock.Object)
	if !ok {
		return ""
	}
	found, _ := object.Get(key)
	text, _ := found.(string)
	return text
}

func arrayAt(value any, key string) []any {
	object, ok := value.(*sock.Object)
	if !ok {
		return nil
	}
	found, _ := object.Get(key)
	items, _ := found.([]any)
	return items
}

func fieldOrNull(value any, key string) any {
	object, ok := value.(*sock.Object)
	if !ok {
		return nil
	}
	found, _ := object.Get(key)
	return found
}

func padRight(text string, width int) string {
	if count := utf8.RuneCountInString(text); count < width {
		return text + strings.Repeat(" ", width-count)
	}
	return text
}

func asciiEqualFold(a, b string) bool {
	return lowerASCII(a) == lowerASCII(b)
}

func lowerASCII(text string) string {
	lower := []byte(text)
	for i, b := range lower {
		if b >= 'A' && b <= 'Z' {
			lower[i] = b + 'a' - 'A'
		}
	}
	return string(lower)
}

func connections(integration any) []any {
	return arrayAt(integration, "connections")
}

func credentialsOf(integration any) []any {
	var found []any
	for _, connection := range connections(integration) {
		if stringAt(connection, "type") == "credential" {
			found = append(found, connection)
		}
	}
	return found
}

func loadIntegrations(m *Matches) ([]any, error) {
	value, err := requestJSON(m, "GET", "/api/integration", nil)
	if err != nil {
		return nil, err
	}
	return arrayAt(value, "data"), nil
}

func requireInteractive(message string) error {
	if isInteractive() {
		return nil
	}
	return failure("InvalidInput", message)
}

func idsOf(items []any) string {
	ids := make([]string, len(items))
	for i, item := range items {
		ids[i] = stringAt(item, "id")
	}
	return strings.Join(ids, ", ")
}

func resolveIntegration(integrations []any, target string) (any, error) {
	normalized := strings.TrimRight(target, "/")
	for _, integration := range integrations {
		if stringAt(integration, "id") == normalized {
			return integration, nil
		}
	}
	var matches []any
	for _, integration := range integrations {
		if asciiEqualFold(stringAt(integration, "name"), normalized) {
			matches = append(matches, integration)
		}
	}
	switch len(matches) {
	case 1:
		return matches[0], nil
	case 0:
		return nil, failure("IntegrationNotFound", "no integration "+target)
	}
	return nil, failure("AmbiguousName", "integration name \""+target+"\" matches "+idsOf(matches))
}

func login(m *Matches, target, method *string, answers []string) error {
	if err := refuseToAgent("vibest auth login", commandLine("vibest auth login", target)); err != nil {
		return err
	}
	if target == nil {
		if err := requireInteractive("Pass an integration id or name when running without an interactive terminal"); err != nil {
			return err
		}
	}
	WriteStdoutLine("Connect an integration")
	integrations, err := loadIntegrations(m)
	if err != nil {
		return err
	}
	var integration any
	if target != nil {
		integration, err = resolveIntegration(integrations, *target)
	} else {
		integration, err = pickLoginIntegration(integrations)
	}
	if err != nil {
		return err
	}
	name := stringAt(integration, "name")
	chosen, err := chooseMethod(integration, name, method)
	if err != nil {
		return err
	}
	if len(answers) > 0 {
		if index := strings.IndexByte(answers[0], '='); index > 0 {
			return failure("InvalidInput", "unknown form field "+answers[0][:index])
		}
		return failure("InvalidInput", "expected --answer key=value")
	}
	if stringAt(chosen, "type") == "oauth" {
		return loginOAuth(m, integration, name)
	}
	if err := requireInteractive("API key input requires an interactive terminal"); err != nil {
		return err
	}
	prompt := "Enter your " + name + " API key"
	if label, ok := fieldOrNull(chosen, "label").(string); ok {
		prompt = label
	}
	key, err := readSecret(prompt)
	if err != nil {
		return err
	}
	WriteStdoutLine("Saving credential...")
	route := "/api/integration/" + sock.EncodeURIComponent(stringAt(integration, "id")) + "/connect/key"
	if _, err := requestJSON(m, "POST", route, sock.NewObject().Set("key", key)); err != nil {
		return err
	}
	WriteStdoutLine("Connected to " + name)
	WriteStdoutLine("Done")
	return nil
}

func methodName(method any) string {
	if label, ok := fieldOrNull(method, "label").(string); ok {
		return label
	}
	return stringAt(method, "type")
}

func chooseMethod(integration any, name string, wanted *string) (any, error) {
	var methods []any
	for _, item := range arrayAt(integration, "methods") {
		if kind := stringAt(item, "type"); kind == "key" || kind == "oauth" {
			methods = append(methods, item)
		}
	}
	if len(methods) == 0 {
		return nil, errors.New(name + " has no interactive login methods")
	}
	if wanted != nil {
		for _, method := range methods {
			if asciiEqualFold(stringAt(method, "type"), *wanted) || asciiEqualFold(methodName(method), *wanted) {
				return method, nil
			}
		}
		available := make([]string, len(methods))
		for i, method := range methods {
			available[i] = stringAt(method, "type")
		}
		return nil, failure("MethodNotFound", "no authentication method "+*wanted+"; available: "+strings.Join(available, ", "))
	}
	if len(methods) == 1 {
		return methods[0], nil
	}
	if err := requireInteractive("Pass --method when running without an interactive terminal"); err != nil {
		return nil, err
	}
	labels := make([]string, len(methods))
	for i, method := range methods {
		labels[i] = methodName(method)
	}
	picked, ok := askChoice("Select login method", labels)
	if !ok {
		return nil, errCancelled
	}
	return methods[picked], nil
}

func openInBrowser(url string) {
	opener := "xdg-open"
	if runtime.GOOS == "darwin" {
		opener = "open"
	}
	command := exec.Command(opener, url)
	if command.Start() == nil {
		go func() { _ = command.Wait() }()
	}
}

func pastedLines() <-chan string {
	lines := make(chan string)
	go func() {
		reader := bufio.NewReader(os.Stdin)
		for {
			line, err := reader.ReadString('\n')
			if line == "" && err != nil {
				return
			}
			if !utf8.ValidString(line) {
				return
			}
			line = strings.TrimSpace(line)
			if line != "" {
				lines <- line
			}
			if err != nil {
				return
			}
		}
	}()
	return lines
}

func loginOAuth(m *Matches, integration any, name string) error {
	route := "/api/integration/" + sock.EncodeURIComponent(stringAt(integration, "id")) + "/connect/oauth"
	attempt, err := requestJSON(m, "POST", route, nil)
	if err != nil {
		return err
	}
	url := stringAt(attempt, "url")
	WriteStdoutLine("Go to: " + url)
	WriteStdoutLine(stringAt(attempt, "instructions"))
	if isInteractive() {
		openInBrowser(url)
	}
	attemptRoute := route + "/" + sock.EncodeURIComponent(stringAt(attempt, "attemptID"))
	pasted := pastedLines()
	for {
		select {
		case code := <-pasted:
			if _, err := requestJSON(m, "POST", attemptRoute+"/complete", sock.NewObject().Set("code", code)); err != nil {
				progress(err.Error())
			}
		default:
		}
		status, err := requestJSON(m, "GET", attemptRoute, nil)
		if err != nil {
			return err
		}
		switch stringAt(status, "status") {
		case "complete":
			WriteStdoutLine("Connected to " + name)
			WriteStdoutLine("Done")
			return nil
		case "failed":
			return failure("AuthenticationFailed", stringAt(status, "message"))
		case "expired":
			return failure("AuthenticationExpired", "the sign-in was not finished in time")
		}
		time.Sleep(300 * time.Millisecond)
	}
}

func pickLoginIntegration(integrations []any) (any, error) {
	var choices []any
	for _, integration := range integrations {
		methods, ok := fieldOrNull(integration, "methods").([]any)
		if !ok {
			continue
		}
		for _, item := range methods {
			if stringAt(item, "type") != "env" {
				choices = append(choices, integration)
				break
			}
		}
	}
	if len(choices) == 0 {
		return nil, failure("IntegrationNotFound", "no authentication integrations are available")
	}
	labels := make([]string, len(choices))
	for i, integration := range choices {
		labels[i] = stringAt(integration, "name")
	}
	picked, ok := askChoice("Select integration", labels)
	if !ok {
		return nil, errCancelled
	}
	return choices[picked], nil
}

func readSecret(prompt string) (string, error) {
	fd := os.Stdin.Fd()
	original, saved := getTermios(fd)
	if saved {
		hidden := original
		hidden.Lflag &^= syscall.ECHO
		setTermios(fd, &hidden)
		defer setTermios(fd, &original)
	}
	reader := bufio.NewReader(os.Stdin)
	for {
		WriteStdout(prompt + ": ")
		line, err := reader.ReadString('\n')
		WriteStdout("\n")
		if (err != nil && line == "") || (err != nil && err != io.EOF) || !utf8.ValidString(line) {
			return "", errCancelled
		}
		line = strings.TrimRight(line, "\r\n")
		if line != "" {
			return line, nil
		}
		notice("Required")
	}
}

type accountKind int

const (
	removeAccount accountKind = iota
	activateAccount
)

type accountTexts struct {
	command, intro, action, working, done string
}

func (kind accountKind) texts() accountTexts {
	if kind == removeAccount {
		return accountTexts{"vibest auth remove", "Remove an account", "remove", "Removing credential...", "Removed account from"}
	}
	return accountTexts{"vibest auth activate", "Activate an account", "activate", "Activating account...", "Activated account for"}
}

func account(m *Matches, kind accountKind, target, credential *string) error {
	texts := kind.texts()
	if err := refuseToAgent(texts.command, commandLine(texts.command, target, credential)); err != nil {
		return err
	}
	if target == nil {
		if err := requireInteractive("Pass an integration id or name when running without an interactive terminal"); err != nil {
			return err
		}
	}
	if credential == nil {
		if err := requireInteractive("Pass a credential id or label when running without an interactive terminal"); err != nil {
			return err
		}
	}
	WriteStdoutLine(texts.intro)
	integrations, err := loadIntegrations(m)
	if err != nil {
		return err
	}
	var integration any
	if target != nil {
		integration, err = resolveIntegration(integrations, *target)
	} else {
		integration, err = pickStoredIntegration(integrations)
	}
	if err != nil {
		return err
	}
	credentialID, err := chooseCredential(integration, kind, texts.action, credential)
	if err != nil {
		return err
	}
	WriteStdoutLine(texts.working)
	encoded := sock.EncodeURIComponent(credentialID)
	if kind == removeAccount {
		_, err = requestJSON(m, "DELETE", "/api/credential/"+encoded, nil)
	} else {
		_, err = requestJSON(m, "POST", "/api/credential/"+encoded+"/activate", nil)
	}
	if err != nil {
		return err
	}
	WriteStdoutLine(texts.done + " " + stringAt(integration, "name"))
	WriteStdoutLine("Done")
	return nil
}

func pickStoredIntegration(integrations []any) (any, error) {
	var configured []any
	for _, integration := range integrations {
		if len(credentialsOf(integration)) > 0 {
			configured = append(configured, integration)
		}
	}
	if len(configured) == 0 {
		return nil, failure("CredentialNotFound", "no stored credentials")
	}
	labels := make([]string, len(configured))
	for i, integration := range configured {
		credentials := credentialsOf(integration)
		accounts := make([]string, len(credentials))
		for j, credential := range credentials {
			accounts[j] = stringAt(credential, "label")
		}
		labels[i] = stringAt(integration, "name") + " (" + strings.Join(accounts, ", ") + ")"
	}
	picked, ok := askChoice("Select integration", labels)
	if !ok {
		return nil, errCancelled
	}
	return configured[picked], nil
}

func chooseCredential(integration any, kind accountKind, action string, target *string) (string, error) {
	name := stringAt(integration, "name")
	credentials := credentialsOf(integration)
	if len(credentials) == 0 {
		var environment []string
		for _, connection := range connections(integration) {
			if stringAt(connection, "type") == "env" {
				environment = append(environment, stringAt(connection, "name"))
			}
		}
		if len(environment) > 0 && kind == removeAccount {
			return "", failure("CredentialInEnvironment", name+" is authenticated through "+strings.Join(environment, ", ")+"; unset the environment variable to disconnect")
		}
		return "", failure("CredentialNotFound", "no stored credentials for "+name)
	}
	if target != nil {
		for _, credential := range credentials {
			if stringAt(credential, "id") == *target {
				return stringAt(credential, "id"), nil
			}
		}
		var matches []any
		for _, credential := range credentials {
			if strings.ToLower(stringAt(credential, "label")) == strings.ToLower(*target) {
				matches = append(matches, credential)
			}
		}
		switch len(matches) {
		case 1:
			return stringAt(matches[0], "id"), nil
		case 0:
			return "", failure("CredentialNotFound", "no credential "+*target+" for "+name)
		}
		return "", failure("AmbiguousName", "credential label \""+*target+"\" matches "+idsOf(matches)+"; use an id")
	}
	labels := make([]string, len(credentials))
	for i, credential := range credentials {
		label, id := stringAt(credential, "label"), stringAt(credential, "id")
		if i == 0 {
			labels[i] = label + " (active) " + id
		} else {
			labels[i] = label + " " + id
		}
	}
	picked, ok := askChoice("Select "+name+" account to "+action, labels)
	if !ok {
		return "", errCancelled
	}
	return stringAt(credentials[picked], "id"), nil
}
