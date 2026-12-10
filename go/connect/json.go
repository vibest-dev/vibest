package connect

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

const maxJSONDepth = 64

type reqHead struct {
	method  string
	path    string
	headers [][2]string
}

type jsonCursor struct {
	input string
	pos   int
}

func (c *jsonCursor) skipWhitespace() {
	for c.pos < len(c.input) && strings.IndexByte(" \t\r\n", c.input[c.pos]) >= 0 {
		c.pos++
	}
}

func (c *jsonCursor) peek() (byte, bool) {
	if c.pos < len(c.input) {
		return c.input[c.pos], true
	}
	return 0, false
}

func (c *jsonCursor) peekIs(b byte) bool {
	got, ok := c.peek()
	return ok && got == b
}

func (c *jsonCursor) peekDigit() bool {
	got, ok := c.peek()
	return ok && isDigit(got)
}

func (c *jsonCursor) next() (byte, bool) {
	got, ok := c.peek()
	if ok {
		c.pos++
	}
	return got, ok
}

func (c *jsonCursor) consume(expected byte) bool {
	c.skipWhitespace()
	got, ok := c.next()
	return ok && got == expected
}

func (c *jsonCursor) parseHex4() (rune, bool) {
	var value rune
	for range 4 {
		b, ok := c.next()
		if !ok {
			return 0, false
		}
		digit, err := strconv.ParseUint(string(b), 16, 8)
		if err != nil {
			return 0, false
		}
		value = value<<4 | rune(digit)
	}
	return value, true
}

func (c *jsonCursor) parseEscape(out *strings.Builder) bool {
	b, ok := c.next()
	if !ok {
		return false
	}
	if simple, found := map[byte]byte{'"': '"', '\\': '\\', '/': '/', 'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t'}[b]; found {
		out.WriteByte(simple)
		return true
	}
	if b != 'u' {
		return false
	}
	code, ok := c.parseHex4()
	if !ok {
		return false
	}
	switch {
	case code >= 0xD800 && code <= 0xDBFF:
		if !c.consumeRaw('\\') || !c.consumeRaw('u') {
			return false
		}
		low, ok := c.parseHex4()
		if !ok || low < 0xDC00 || low > 0xDFFF {
			return false
		}
		out.WriteRune(0x10000 + (code-0xD800)<<10 | (low - 0xDC00))
	case code >= 0xDC00 && code <= 0xDFFF:
		return false
	default:
		out.WriteRune(code)
	}
	return true
}

func (c *jsonCursor) consumeRaw(expected byte) bool {
	got, ok := c.next()
	return ok && got == expected
}

func (c *jsonCursor) parseString() (string, bool) {
	if !c.consume('"') {
		return "", false
	}
	var out strings.Builder
	chunkStart := c.pos
	for {
		b, ok := c.next()
		if !ok {
			return "", false
		}
		switch {
		case b == '"':
			out.WriteString(c.input[chunkStart : c.pos-1])
			return out.String(), true
		case b == '\\':
			out.WriteString(c.input[chunkStart : c.pos-1])
			if !c.parseEscape(&out) {
				return "", false
			}
			chunkStart = c.pos
		case b < 0x20:
			return "", false
		}
	}
}

func (c *jsonCursor) parseHeaders() ([][2]string, bool) {
	if !c.consume('[') {
		return nil, false
	}
	c.skipWhitespace()
	headers := [][2]string{}
	if c.peekIs(']') {
		c.pos++
		return headers, true
	}
	for {
		if !c.consume('[') {
			return nil, false
		}
		name, ok := c.parseString()
		if !ok || !c.consume(',') {
			return nil, false
		}
		value, ok := c.parseString()
		if !ok || !c.consume(']') {
			return nil, false
		}
		headers = append(headers, [2]string{name, value})
		c.skipWhitespace()
		b, _ := c.next()
		switch b {
		case ',':
			continue
		case ']':
			return headers, true
		default:
			return nil, false
		}
	}
}

func (c *jsonCursor) skipLiteral(literal string) bool {
	if strings.HasPrefix(c.input[c.pos:], literal) {
		c.pos += len(literal)
		return true
	}
	return false
}

func (c *jsonCursor) skipDigits() {
	for c.peekDigit() {
		c.pos++
	}
}

func (c *jsonCursor) skipRequiredDigits() bool {
	b, ok := c.next()
	if !ok || !isDigit(b) {
		return false
	}
	c.skipDigits()
	return true
}

func (c *jsonCursor) skipNumber() bool {
	if c.peekIs('-') {
		c.pos++
	}
	b, ok := c.next()
	switch {
	case !ok:
		return false
	case b >= '1' && b <= '9':
		c.skipDigits()
	case b != '0':
		return false
	}
	if c.peekIs('.') {
		c.pos++
		if !c.skipRequiredDigits() {
			return false
		}
	}
	if c.peekIs('e') || c.peekIs('E') {
		c.pos++
		if c.peekIs('+') || c.peekIs('-') {
			c.pos++
		}
		if !c.skipRequiredDigits() {
			return false
		}
	}
	return true
}

func (c *jsonCursor) skipSequence(closer byte, item func() bool) bool {
	c.pos++
	c.skipWhitespace()
	if c.peekIs(closer) {
		c.pos++
		return true
	}
	for {
		if !item() {
			return false
		}
		c.skipWhitespace()
		b, _ := c.next()
		switch b {
		case ',':
			continue
		case closer:
			return true
		default:
			return false
		}
	}
}

func (c *jsonCursor) skipValue(depth int) bool {
	if depth > maxJSONDepth {
		return false
	}
	c.skipWhitespace()
	b, ok := c.peek()
	if !ok {
		return false
	}
	switch {
	case b == '"':
		_, ok := c.parseString()
		return ok
	case b == '{':
		return c.skipSequence('}', func() bool {
			_, ok := c.parseString()
			return ok && c.consume(':') && c.skipValue(depth+1)
		})
	case b == '[':
		return c.skipSequence(']', func() bool { return c.skipValue(depth + 1) })
	case b == 't':
		return c.skipLiteral("true")
	case b == 'f':
		return c.skipLiteral("false")
	case b == 'n':
		return c.skipLiteral("null")
	case b == '-' || isDigit(b):
		return c.skipNumber()
	}
	return false
}

func isDigit(b byte) bool {
	return b >= '0' && b <= '9'
}

func decodeReqHead(payload []byte) (reqHead, bool) {
	if !utf8.Valid(payload) {
		return reqHead{}, false
	}
	c := &jsonCursor{input: string(payload)}
	if !c.consume('{') {
		return reqHead{}, false
	}
	c.skipWhitespace()
	var method, path *string
	var headers [][2]string
	if c.peekIs('}') {
		c.pos++
	} else if !c.parseFields(&method, &path, &headers) {
		return reqHead{}, false
	}
	c.skipWhitespace()
	if c.pos != len(c.input) || method == nil || path == nil || headers == nil {
		return reqHead{}, false
	}
	return reqHead{method: *method, path: *path, headers: headers}, true
}

func (c *jsonCursor) parseFields(method, path **string, headers *[][2]string) bool {
	for {
		key, ok := c.parseString()
		if !ok || !c.consume(':') {
			return false
		}
		switch key {
		case "method", "path":
			value, ok := c.parseString()
			if !ok {
				return false
			}
			if key == "method" {
				*method = &value
			} else {
				*path = &value
			}
		case "headers":
			if *headers, ok = c.parseHeaders(); !ok {
				return false
			}
		default:
			if !c.skipValue(0) {
				return false
			}
		}
		c.skipWhitespace()
		b, _ := c.next()
		switch b {
		case ',':
			continue
		case '}':
			return true
		default:
			return false
		}
	}
}

func writeEscapedString(out *strings.Builder, value string) {
	out.WriteByte('"')
	for _, r := range value {
		switch r {
		case '"':
			out.WriteString("\\\"")
		case '\\':
			out.WriteString("\\\\")
		case '\b':
			out.WriteString("\\b")
		case '\f':
			out.WriteString("\\f")
		case '\n':
			out.WriteString("\\n")
		case '\r':
			out.WriteString("\\r")
		case '\t':
			out.WriteString("\\t")
		default:
			if r < 0x20 {
				fmt.Fprintf(out, "\\u%04x", r)
			} else {
				out.WriteRune(r)
			}
		}
	}
	out.WriteByte('"')
}

func encodeResHead(status int, headers [][2]string) []byte {
	var out strings.Builder
	fmt.Fprintf(&out, "{\"status\":%d,\"headers\":[", status)
	for i, header := range headers {
		if i > 0 {
			out.WriteByte(',')
		}
		out.WriteByte('[')
		writeEscapedString(&out, header[0])
		out.WriteByte(',')
		writeEscapedString(&out, header[1])
		out.WriteByte(']')
	}
	out.WriteString("]}")
	return []byte(out.String())
}
