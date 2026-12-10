package cli

import (
	"errors"
	"os"
	"strconv"
	"unicode/utf8"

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

func savedSettingIn(home, key string) (string, bool) {
	data, err := os.ReadFile(pathJoin(home, "vibest.json"))
	if err != nil || !utf8.Valid(data) {
		return "", false
	}
	stripped, ok := stripJSONC(string(data))
	if !ok {
		return "", false
	}
	parsed, err := sock.ParseJSON([]byte(stripped))
	if err != nil {
		return "", false
	}
	settings, ok := parsed.(*sock.Object)
	if !ok {
		return "", false
	}
	for _, field := range []string{"defaultRuntime", "defaultHarness"} {
		if value, present := settings.Get(field); present {
			if text, ok := value.(string); !ok || text == "" {
				return "", false
			}
		}
	}
	value, _ := settings.Get(key)
	text, ok := value.(string)
	return text, ok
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

func saveSettingIn(home, key, value string, ui Ui) error {
	config := pathJoin(home, "vibest.json")
	settings, ok := readPlainSettings(config)
	if !ok {
		ui.WriteStderr(config + " is not plain JSON, so it was left as it is; add \"" + key + "\": \"" + value + "\" to it yourself")
		return nil
	}
	settings.Set(key, value)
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
