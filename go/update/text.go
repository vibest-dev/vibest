package update

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

func debugString(s string) string {
	var out strings.Builder
	out.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			out.WriteString("\\\"")
		case '\\':
			out.WriteString("\\\\")
		case '\n':
			out.WriteString("\\n")
		case '\r':
			out.WriteString("\\r")
		case '\t':
			out.WriteString("\\t")
		case 0:
			out.WriteString("\\0")
		default:
			if unicode.IsGraphic(r) && !unicode.In(r, unicode.Mn, unicode.Me) {
				out.WriteRune(r)
			} else {
				fmt.Fprintf(&out, "\\u{%x}", r)
			}
		}
	}
	out.WriteByte('"')
	return out.String()
}

func lossy(data []byte) string {
	return strings.ToValidUTF8(string(data), string(utf8.RuneError))
}

func joinPath(base, name string) string {
	if base == "" || strings.HasSuffix(base, "/") {
		return base + name
	}
	return base + "/" + name
}

func parentPath(path string) (string, bool) {
	trimmed := strings.TrimRight(path, "/")
	if trimmed == "" {
		return "", false
	}
	index := strings.LastIndex(trimmed, "/")
	if index < 0 {
		return "", true
	}
	parent := strings.TrimRight(trimmed[:index], "/")
	if parent == "" {
		return "/", true
	}
	return parent, true
}
