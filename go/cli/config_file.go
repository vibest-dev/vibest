package cli

import (
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func nextSignificantAfterComma(chars []rune) (rune, bool) {
	for i := 0; i < len(chars); i++ {
		ch := chars[i]
		if ch < 0x80 && isASCIIWhitespace(byte(ch)) {
			continue
		}
		if ch == '/' && i+1 < len(chars) {
			switch chars[i+1] {
			case '/':
				i += 2
				for i < len(chars) && chars[i] != '\n' {
					i++
				}
				continue
			case '*':
				i += 2
				for i < len(chars) && !(chars[i] == '*' && i+1 < len(chars) && chars[i+1] == '/') {
					i++
				}
				i++
				continue
			}
		}
		return ch, true
	}
	return 0, false
}

func isASCIIWhitespace(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\r' || b == '\f'
}

func stripJSONC(input string) (string, bool) {
	chars := []rune(input)
	out := make([]rune, 0, len(chars))
	inString := false
	for i := 0; i < len(chars); i++ {
		ch := chars[i]
		if inString {
			out = append(out, ch)
			if ch == '\\' {
				if i+1 < len(chars) {
					i++
					out = append(out, chars[i])
				}
			} else if ch == '"' {
				inString = false
			}
			continue
		}
		if ch == '"' {
			inString = true
			out = append(out, ch)
			continue
		}
		if ch == '/' && i+1 < len(chars) {
			switch chars[i+1] {
			case '/':
				i += 2
				for ; i < len(chars); i++ {
					if chars[i] == '\n' {
						out = append(out, '\n')
						break
					}
				}
				continue
			case '*':
				i += 2
				closed := false
				for ; i < len(chars); i++ {
					if chars[i] == '*' && i+1 < len(chars) && chars[i+1] == '/' {
						i++
						closed = true
						break
					}
					if chars[i] == '\n' {
						out = append(out, '\n')
					}
				}
				if !closed {
					return "", false
				}
				continue
			}
		}
		if ch == ',' {
			if next, ok := nextSignificantAfterComma(chars[i+1:]); ok && (next == '}' || next == ']') {
				continue
			}
		}
		out = append(out, ch)
	}
	return string(out), true
}

type fileDefaults struct {
	api.ConfigDefaults
	hasMessageLimit bool
}

func savedDefaults(home string) fileDefaults {
	var defaults fileDefaults
	data, err := os.ReadFile(pathJoin(home, "vibest.json"))
	if err != nil || !utf8.Valid(data) {
		return defaults
	}
	stripped, ok := stripJSONC(string(data))
	if !ok {
		return defaults
	}
	parsed, err := sock.ParseJSON([]byte(stripped))
	if err != nil {
		return defaults
	}
	settings, ok := parsed.(*sock.Object)
	if !ok {
		return defaults
	}
	_, defaults.hasMessageLimit = settings.Get("maxMessagesPerTurn")
	for _, key := range settings.Keys() {
		value, _ := settings.Get(key)
		if number, ok := value.(json.Number); ok {
			value, _ = number.Float64()
		}
		if one, err := json.Marshal(sock.NewObject().Set(key, value)); err == nil {
			_ = json.Unmarshal(one, &defaults.ConfigDefaults)
		}
	}
	return defaults
}

func setting(value *string) (string, bool) {
	if value == nil || *value == "" {
		return "", false
	}
	return *value, true
}

func readPlainSettings(config string) (*sock.Object, bool) {
	data, err := os.ReadFile(config)
	if sock.IsNotExist(err) {
		return sock.NewObject(), true
	}
	if err != nil || !utf8.Valid(data) {
		return nil, false
	}
	parsed, err := sock.ParseJSON(data)
	if err != nil {
		return nil, false
	}
	settings, ok := parsed.(*sock.Object)
	return settings, ok
}

func saveDefaults(home string, set api.ConfigDefaults, ui Ui) error {
	config := pathJoin(home, "vibest.json")
	encoded, err := json.Marshal(set)
	if err != nil {
		return err
	}
	parsed, err := sock.ParseJSON(encoded)
	if err != nil {
		return err
	}
	fields := parsed.(*sock.Object)
	settings, ok := readPlainSettings(config)
	if !ok {
		ui.WriteStderr(config + " is not plain JSON, so it was left as it is; add " + strings.Trim(string(encoded), "{}") + " to it yourself")
		return nil
	}
	for _, key := range fields.Keys() {
		value, _ := fields.Get(key)
		settings.Set(key, value)
	}
	staged := pathJoin(home, "vibest.json."+strconv.Itoa(os.Getpid())+".tmp")
	if err := os.MkdirAll(home, 0o777); err != nil {
		return errors.New(launchFailed("failed to create " + home + ": " + sock.OSErrorText(err)))
	}
	if err := os.WriteFile(staged, []byte(sock.PrettyJSON(settings)+"\n"), 0o666); err != nil {
		return errors.New(launchFailed("failed to write " + staged + ": " + sock.OSErrorText(err)))
	}
	if err := os.Rename(staged, config); err != nil {
		return errors.New(launchFailed("failed to replace " + config + ": " + sock.OSErrorText(err)))
	}
	return nil
}

func configShown(home string) string {
	config := pathJoin(home, "vibest.json")
	if rest, ok := strings.CutPrefix(config, homes.User+"/"); ok && homes.User != "" {
		return "~/" + rest
	}
	return config
}
