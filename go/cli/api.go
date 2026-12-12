package cli

import (
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

const apiExitCodes = `Exit codes:
  0  the call succeeded; stdout holds the response JSON (nothing for no content, one JSON line per event for a stream)
  1  the call failed: vibestd answered with an error, could not be reached or started, or an input file could not be read; stderr says why
  2  the command line is wrong: an unknown operation or flag, a value of the wrong type, a missing required field, or --data that is not a JSON object`

const apiAbout = "Call one vibestd operation by its id and print its answer unchanged, as JSON. Path parameters and scalar body or query fields are flags named after the field in kebab case (--session-id, --title); repeat a flag for each item of an array; nested values come from --data '<json object>', which the flags override. Flags take their value literally; --data alone reads @path from a file, or - from stdin. The call carries the same caller as every vibest command: this agent's session, or the user, and the project of this directory"

const apiFind = "vibest api <group> lists its operations; vibest api <operation> --help shows its fields and an example; vibest api --search '<words>' finds operations by id and description"

func apiCommand() *Command {
	cmd := &Command{
		Name:      "api",
		About:     "Call any vibestd operation by its id; prints the answer as JSON",
		LongAbout: apiAbout,
		AfterHelp: apiFind + "\n\n" + apiExitCodes,
		Args:      []*Arg{{ID: "search", Long: "search", Help: "List the operations whose id or description holds every one of these words", ValueName: "words", Validate: nonEmpty}},
		Run:       apiList,
		Prints:    "plain text: the operation groups, or the operations that match --search",
	}
	for _, group := range Groups {
		cmd.Subcommands = append(cmd.Subcommands, groupCommand(group))
	}
	for i := range Operations {
		cmd.Subcommands = append(cmd.Subcommands, operationCommand(&Operations[i]))
	}
	return cmd
}

func groupOperations(group string) []*Operation {
	var out []*Operation
	for i := range Operations {
		if Operations[i].Group == group {
			out = append(out, &Operations[i])
		}
	}
	return out
}

func groupCommand(group Group) *Command {
	return &Command{
		Name:   group.Name,
		About:  group.About,
		Prints: "plain text: the group's operations, one per line",
		Run: func(*Matches) int {
			WriteStdout(operationLines(groupOperations(group.Name)))
			return 0
		},
	}
}

func operationLines(ops []*Operation) string {
	width := 0
	for _, op := range ops {
		width = max(width, len(op.ID))
	}
	var out strings.Builder
	for _, op := range ops {
		out.WriteString(padRight(op.ID, width+2) + op.Summary + "\n")
	}
	return out.String()
}

func searchOperations(words string) []*Operation {
	terms := strings.Fields(strings.ToLower(words))
	var out []*Operation
	for i := range Operations {
		op := &Operations[i]
		text := strings.ToLower(op.ID + " " + op.Summary + " " + op.About)
		if !slices.ContainsFunc(terms, func(term string) bool { return !strings.Contains(text, term) }) {
			out = append(out, op)
		}
	}
	return out
}

func flagName(field string) string {
	var out strings.Builder
	for _, r := range field {
		if unicode.IsUpper(r) {
			out.WriteByte('-')
			r = unicode.ToLower(r)
		}
		out.WriteRune(r)
	}
	return out.String()
}

func numberValue(text string) error {
	if !decimal(text, true) {
		return errors.New("Expected a number")
	}
	return nil
}

func booleanValue(text string) error {
	if text != "true" && text != "false" {
		return errors.New("Expected true or false")
	}
	return nil
}

func isFlag(field Field) bool {
	return field.Kind != KindJSON
}

func operationCommand(op *Operation) *Command {
	cmd := &Command{
		Name:      op.ID,
		About:     op.Summary,
		Hide:      true,
		LongAbout: operationHelp(op),
		AfterHelp: "Example:\n  " + operationExample(op),
		Returns:   []string{op.ID},
		Spills:    spillable(op),
		Run: func(m *Matches) int {
			return apiRun(op, m)
		},
	}
	for _, field := range op.Fields {
		if !isFlag(field) {
			continue
		}
		arg := &Arg{ID: field.Name, Long: flagName(field.Name), Help: field.About, ValueName: field.Type, Choices: field.Choices}
		switch {
		case field.List:
			arg.Action = Append
		case field.Kind == KindBool:
			arg.Action = SetTrue
		}
		switch field.Kind {
		case KindInt:
			arg.Validate = integerValue
		case KindNumber:
			arg.Validate = numberValue
		case KindBool:
			if field.List {
				arg.Validate = booleanValue
			}
		}
		cmd.Args = append(cmd.Args, arg)
	}
	if op.Machine {
		cmd.Args = append(cmd.Args, &Arg{ID: "machine", Long: "machine", Help: "Send the call to another machine (vibest api machine.list); its paths stay as given", ValueName: "machine", Validate: nonEmpty})
	}
	cmd.Args = append(cmd.Args, &Arg{ID: "data", Long: "data", Help: "A JSON object of fields, for nested values; the flags override its keys. @path reads a file, - reads stdin", ValueName: "json"})
	return cmd
}

func fieldName(field Field) string {
	if !isFlag(field) {
		return field.Name + " (in --data)"
	}
	return "--" + flagName(field.Name)
}

func fieldLine(field Field, width int) string {
	name := fieldName(field)
	facts := []string{field.Type}
	if field.Required {
		facts = append(facts, "required")
	}
	if len(field.Choices) > 0 {
		facts = append(facts, "one of: "+strings.Join(field.Choices, ", "))
	}
	if field.LocalPath {
		facts = append(facts, "a path; a relative one is from this directory")
	}
	line := "  " + padRight(name, width+2) + strings.Join(facts, ", ")
	if field.About != "" {
		line += "  " + field.About
	}
	return line
}

func operationHelp(op *Operation) string {
	text := op.Summary
	if op.About != "" {
		text += ". " + op.About
	}
	text += "\n\n" + op.Method + " " + op.Path
	if op.Stream {
		text += ", a stream: one JSON line per event"
	}
	if len(op.Fields) > 0 {
		width := 0
		for _, field := range op.Fields {
			width = max(width, len(fieldName(field)))
		}
		text += "\n\nFields:"
		for _, field := range op.Fields {
			text += "\n" + fieldLine(field, width)
		}
	}
	return text
}

func operationExample(op *Operation) string {
	parts := []string{"vibest api " + op.ID}
	data := sock.NewObject()
	for _, field := range op.Fields {
		switch {
		case !field.Required:
		case !isFlag(field):
			data.Set(field.Name, emptyValue(field))
		case field.Kind == KindBool && !field.List:
			parts = append(parts, "--"+flagName(field.Name))
		default:
			parts = append(parts, "--"+flagName(field.Name), exampleValue(field))
		}
	}
	if data.Len() > 0 {
		parts = append(parts, "--data", "'"+sock.JSON(data)+"'")
	}
	return strings.Join(parts, " ")
}

func emptyValue(field Field) any {
	if strings.HasSuffix(field.Type, "[]") {
		return []any{}
	}
	return sock.NewObject()
}

func exampleValue(field Field) string {
	switch {
	case len(field.Choices) > 0:
		return field.Choices[0]
	case field.Kind == KindInt || field.Kind == KindNumber:
		return "1"
	case field.Kind == KindBool:
		return "true"
	}
	return "<" + flagName(field.Name) + ">"
}

func apiList(m *Matches) int {
	if words, ok := m.Value("search"); ok {
		found := searchOperations(words)
		if len(found) == 0 {
			WriteStderrLine("No operation matches " + words + "; vibest api lists the groups")
			return 0
		}
		WriteStdout(operationLines(found))
		return 0
	}
	width := 0
	for _, group := range Groups {
		width = max(width, len(group.Name))
	}
	var out strings.Builder
	for _, group := range Groups {
		count := strconv.Itoa(len(groupOperations(group.Name)))
		out.WriteString(padRight(group.Name, width+2) + padRight(count, 4) + group.About + "\n")
	}
	out.WriteString("\n" + apiFind + "\n")
	WriteStdout(out.String())
	return 0
}

type usageError string

func (e usageError) Error() string {
	return string(e)
}

func argumentText(raw, what string) (string, error) {
	switch {
	case raw == "-":
		data, err := readStdinText()
		if err != nil {
			return "", errors.New(guidance("StdinReadFailed", "cannot read "+what+" from stdin: "+err.Error(), "Pipe the "+what+" in, or pass it inline or as @file; nothing was sent.", "caller"))
		}
		return data, nil
	case strings.HasPrefix(raw, "@"):
		data, err := readTextFile(raw[1:])
		if err != nil {
			return "", errors.New(guidance("FileReadFailed", "cannot read "+what+" from "+raw[1:]+": "+err.Error(), "Give a readable file after @, or pass the "+what+" inline; nothing was sent.", "caller"))
		}
		return data, nil
	}
	return raw, nil
}

func flagValue(field Field, raw string) (any, error) {
	switch field.Kind {
	case KindInt, KindNumber:
		return json.Number(raw), nil
	case KindBool:
		return raw == "true", nil
	}
	return raw, nil
}

func givenData(m *Matches) (*sock.Object, error) {
	raw, ok := m.Value("data")
	if !ok {
		return sock.NewObject(), nil
	}
	text, err := argumentText(raw, "--data")
	if err != nil {
		return nil, err
	}
	parsed, err := sock.ParseJSON([]byte(text))
	object, isObject := parsed.(*sock.Object)
	if err != nil || !isObject {
		return nil, usageError("InvalidInput: --data must be a JSON object")
	}
	return object, nil
}

func localValue(value any, cwd string) any {
	switch value := value.(type) {
	case string:
		return resolveLexicalPath(cwd, value)
	case []any:
		resolved := make([]any, len(value))
		for i, item := range value {
			resolved[i] = localValue(item, cwd)
		}
		return resolved
	}
	return value
}

func operationInput(op *Operation, m *Matches, caller CallerContext) (*sock.Object, error) {
	data, err := givenData(m)
	if err != nil {
		return nil, err
	}
	for _, field := range op.Fields {
		raws := m.Values(field.Name)
		if !isFlag(field) || len(raws) == 0 {
			continue
		}
		values := make([]any, len(raws))
		for i, raw := range raws {
			if values[i], err = flagValue(field, raw); err != nil {
				return nil, err
			}
		}
		if field.List {
			data.Set(field.Name, values)
		} else {
			data.Set(field.Name, values[0])
		}
	}
	for _, field := range op.Fields {
		if value, ok := data.Get(field.Name); ok && field.LocalPath && caller.Machine == "" {
			data.Set(field.Name, localValue(value, caller.Cwd))
		}
	}
	for _, field := range op.Fields {
		if _, ok := data.Get(field.Name); ok || !field.Required {
			continue
		}
		if field.Name == "callerEnv" {
			data.Set(field.Name, callerEnvFrom(os.Environ()))
			continue
		}
		if isFlag(field) {
			return nil, usageError("InvalidInput: --" + flagName(field.Name) + " is required")
		}
		return nil, usageError("InvalidInput: " + field.Name + " is required; give it in --data")
	}
	return data, nil
}

func operationRequest(op *Operation, input *sock.Object) (string, any, error) {
	path, query := op.Path, ""
	var body *sock.Object
	if op.HasBody {
		body = sock.NewObject()
	}
	places := map[string]Place{}
	for _, field := range op.Fields {
		places[field.Name] = field.Place
	}
	for _, name := range input.Keys() {
		value, _ := input.Get(name)
		place, known := places[name]
		switch {
		case known && place == PlacePath:
			path = strings.ReplaceAll(path, "{"+name+"}", sock.EncodeURIComponent(queryText(value)))
		case known && place == PlaceQuery:
			items, isList := value.([]any)
			if !isList {
				items = []any{value}
			}
			for _, item := range items {
				query += "&" + name + "=" + sock.EncodeURIComponent(queryText(item))
			}
		case body != nil:
			body.Set(name, value)
		default:
			return "", nil, usageError("InvalidInput: " + op.ID + " has no field " + name)
		}
	}
	if query != "" {
		query = "?" + query[1:]
	}
	if body == nil {
		return path + query, nil, nil
	}
	return path + query, body, nil
}

func apiRun(op *Operation, m *Matches) int {
	caller, ok := callerFromEnv()
	if !ok {
		WriteStderrLine(noCurrentDir)
		return 1
	}
	if op.Machine {
		caller.Machine, _ = m.Value("machine")
	}
	input, err := operationInput(op, m, caller)
	var target string
	var body any
	if err == nil {
		target, body, err = operationRequest(op, input)
	}
	var usage usageError
	switch {
	case errors.As(err, &usage):
		WriteStderrLine(usage.Error())
		return 2
	case err != nil:
		WriteStderrLine(err.Error())
		return 1
	}
	if op.Project && !caller.locateProject() {
		return 1
	}
	caller.Minimal = minimalAnswer(m)
	client, _, err := connectAPI(caller)
	if err != nil {
		return dispatchConnectError(err)
	}
	client = client.WithoutTimeout()
	if op.Stream {
		return streamOperation(client, op, target, body)
	}
	value, present, err := client.Call(op.Method, target, nil, body)
	if err != nil {
		WriteStderrLine(rawErrorLine(err))
		return 1
	}
	if present {
		writeJSONLine(value)
	}
	return 0
}

func openStream(client *api.Client, method, target string, body any) (*api.SseStream, error) {
	if method == "POST" {
		return client.PostSSE(target, body)
	}
	return client.GetSSE(target)
}

func streamOperation(client *api.Client, op *Operation, target string, body any) int {
	stream, err := openStream(client, op.Method, target, body)
	if err != nil {
		WriteStderrLine(rawErrorLine(err))
		return 1
	}
	defer stream.Close()
	for {
		var event json.RawMessage
		more, err := stream.Next(&event)
		if err != nil {
			WriteStderrLine(rawErrorLine(err))
			return 1
		}
		if !more {
			return 0
		}
		WriteStdoutLine(string(event))
	}
}
