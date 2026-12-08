package api

import (
	"bytes"
	"math"
	"reflect"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

type serdeEnum struct {
	name     string
	tag      string
	untagged bool
	variants []string
}

type serdeEnumerated interface {
	serdeEnum() serdeEnum
}

var serdeEnumType = reflect.TypeFor[serdeEnumerated]()

var anyType = reflect.TypeFor[any]()

type serdeError struct {
	message string
	line    int
	column  int
}

func (e *serdeError) Error() string {
	if e.line == 0 {
		return e.message
	}
	return e.message + " at line " + strconv.Itoa(e.line) + " column " + strconv.Itoa(e.column)
}

func customError(message string) error {
	return &serdeError{message: message}
}

const (
	errEOFList           = "EOF while parsing a list"
	errEOFObject         = "EOF while parsing an object"
	errEOFString         = "EOF while parsing a string"
	errEOFValue          = "EOF while parsing a value"
	errExpectedColon     = "expected `:`"
	errExpectedListEnd   = "expected `,` or `]`"
	errExpectedObjectEnd = "expected `,` or `}`"
	errExpectedIdent     = "expected ident"
	errExpectedValue     = "expected value"
	errInvalidEscape     = "invalid escape"
	errInvalidNumber     = "invalid number"
	errNumberOutOfRange  = "number out of range"
	errInvalidCodePoint  = "invalid unicode code point"
	errKeyMustBeString   = "key must be a string"
	errLoneSurrogate     = "lone leading surrogate in hex escape"
	errTrailingComma     = "trailing comma"
	errTrailingChars     = "trailing characters"
	errEndOfHexEscape    = "unexpected end of hex escape"
	errRecursionLimit    = "recursion limit exceeded"
)

var errControlCharacter = "control character (" + string(rune(92)) + "u0000-" + string(rune(92)) + "u001F) found while parsing a string"

func invalidType(unexpected, expected string) error {
	return customError("invalid type: " + unexpected + ", expected " + expected)
}

func invalidValue(unexpected, expected string) error {
	return customError("invalid value: " + unexpected + ", expected " + expected)
}

func invalidLength(length int, expected string) error {
	return customError("invalid length " + strconv.Itoa(length) + ", expected " + expected)
}

func missingField(name string) error {
	return customError("missing field `" + name + "`")
}

func duplicateField(name string) error {
	return customError("duplicate field `" + name + "`")
}

func unknownVariant(variant string, expected ...string) error {
	quoted := make([]string, len(expected))
	for i, value := range expected {
		quoted[i] = "`" + value + "`"
	}
	var tail string
	switch len(quoted) {
	case 0:
		tail = "there are no variants"
	case 1:
		tail = "expected " + quoted[0]
	case 2:
		tail = "expected " + quoted[0] + " or " + quoted[1]
	default:
		tail = "expected one of " + strings.Join(quoted, ", ")
	}
	return customError("unknown variant `" + variant + "`, " + tail)
}

func untaggedMismatch(name string) error {
	return customError("data did not match any variant of untagged enum " + name)
}

func elementsExpected(count int, in string) string {
	if count == 1 {
		return "1 element in " + in
	}
	return strconv.Itoa(count) + " elements in " + in
}

func serdeUnmarshal(data []byte, v any) error {
	r := &serdeReader{data: data, depth: 128}
	if err := r.decode(reflect.ValueOf(v).Elem()); err != nil {
		return err
	}
	if _, ok := r.whitespace(); ok {
		return r.peekError(errTrailingChars)
	}
	return nil
}

type serdeReader struct {
	data  []byte
	index int
	depth int
}

func (r *serdeReader) peek() (byte, bool) {
	if r.index < len(r.data) {
		return r.data[r.index], true
	}
	return 0, false
}

func (r *serdeReader) peekOrNull() byte {
	b, _ := r.peek()
	return b
}

func (r *serdeReader) next() (byte, bool) {
	b, ok := r.peek()
	if ok {
		r.index++
	}
	return b, ok
}

func (r *serdeReader) whitespace() (byte, bool) {
	for r.index < len(r.data) {
		switch b := r.data[r.index]; b {
		case ' ', '\n', '\t', '\r':
			r.index++
		default:
			return b, true
		}
	}
	return 0, false
}

func (r *serdeReader) positionOf(index int) (int, int) {
	start := bytes.LastIndexByte(r.data[:index], '\n') + 1
	return 1 + bytes.Count(r.data[:start], []byte{'\n'}), index - start
}

func (r *serdeReader) errorAt(index int, message string) error {
	line, column := r.positionOf(index)
	return &serdeError{message: message, line: line, column: column}
}

func (r *serdeReader) error(message string) error {
	return r.errorAt(r.index, message)
}

func (r *serdeReader) peekError(message string) error {
	return r.errorAt(min(len(r.data), r.index+1), message)
}

func (r *serdeReader) fix(err error) error {
	if e, ok := err.(*serdeError); ok && e.line == 0 {
		return r.error(e.message)
	}
	return err
}

func (r *serdeReader) enter() error {
	r.depth--
	if r.depth == 0 {
		return r.peekError(errRecursionLimit)
	}
	r.index++
	return nil
}

func (r *serdeReader) parseIdent(ident string) error {
	for i := range len(ident) {
		b, ok := r.next()
		if !ok {
			return r.error(errEOFValue)
		}
		if b != ident[i] {
			return r.error(errExpectedIdent)
		}
	}
	return nil
}

type serdeNumber struct {
	kind byte
	u    uint64
	i    int64
	f    float64
}

func (n serdeNumber) unexpected() string {
	switch n.kind {
	case 'u':
		return "integer `" + strconv.FormatUint(n.u, 10) + "`"
	case 'i':
		return "integer `" + strconv.FormatInt(n.i, 10) + "`"
	}
	return "floating point `" + serdeFloat(n.f) + "`"
}

func floatNumber(f float64, err error) (serdeNumber, error) {
	return serdeNumber{kind: 'f', f: f}, err
}

func isDigit(b byte) bool {
	return b >= '0' && b <= '9'
}

func (r *serdeReader) parseInteger(positive bool) (serdeNumber, error) {
	b, ok := r.next()
	if !ok {
		return serdeNumber{}, r.error(errEOFValue)
	}
	switch {
	case b == '0':
		if isDigit(r.peekOrNull()) {
			return serdeNumber{}, r.peekError(errInvalidNumber)
		}
		return r.parseNumber(positive, 0)
	case b >= '1' && b <= '9':
		significand := uint64(b - '0')
		for {
			c := r.peekOrNull()
			if !isDigit(c) {
				return r.parseNumber(positive, significand)
			}
			digit := uint64(c - '0')
			if significand >= math.MaxUint64/10 && (significand > math.MaxUint64/10 || digit > math.MaxUint64%10) {
				return floatNumber(r.parseLongInteger(positive, significand))
			}
			r.index++
			significand = significand*10 + digit
		}
	}
	return serdeNumber{}, r.error(errInvalidNumber)
}

func (r *serdeReader) parseNumber(positive bool, significand uint64) (serdeNumber, error) {
	switch r.peekOrNull() {
	case '.':
		return floatNumber(r.parseDecimal(positive, significand, 0))
	case 'e', 'E':
		return floatNumber(r.parseExponent(positive, significand, 0))
	}
	if positive {
		return serdeNumber{kind: 'u', u: significand}, nil
	}
	negative := -int64(significand)
	if negative >= 0 {
		return serdeNumber{kind: 'f', f: -float64(significand)}, nil
	}
	return serdeNumber{kind: 'i', i: negative}, nil
}

func (r *serdeReader) parseLongInteger(positive bool, significand uint64) (float64, error) {
	exponent := int32(0)
	for {
		switch c := r.peekOrNull(); {
		case isDigit(c):
			r.index++
			exponent++
		case c == '.':
			return r.parseDecimal(positive, significand, exponent)
		case c == 'e' || c == 'E':
			return r.parseExponent(positive, significand, exponent)
		default:
			return r.f64FromParts(positive, significand, exponent)
		}
	}
}

func (r *serdeReader) parseDecimal(positive bool, significand uint64, exponentBefore int32) (float64, error) {
	r.index++
	exponentAfter := int32(0)
	for isDigit(r.peekOrNull()) {
		digit := uint64(r.peekOrNull() - '0')
		if significand >= math.MaxUint64/10 && (significand > math.MaxUint64/10 || digit > math.MaxUint64%10) {
			for isDigit(r.peekOrNull()) {
				r.index++
			}
			return r.parseFraction(positive, significand, exponentBefore+exponentAfter)
		}
		r.index++
		significand = significand*10 + digit
		exponentAfter--
	}
	if exponentAfter == 0 {
		if _, ok := r.peek(); ok {
			return 0, r.peekError(errInvalidNumber)
		}
		return 0, r.peekError(errEOFValue)
	}
	return r.parseFraction(positive, significand, exponentBefore+exponentAfter)
}

func (r *serdeReader) parseFraction(positive bool, significand uint64, exponent int32) (float64, error) {
	if c := r.peekOrNull(); c == 'e' || c == 'E' {
		return r.parseExponent(positive, significand, exponent)
	}
	return r.f64FromParts(positive, significand, exponent)
}

func (r *serdeReader) parseExponent(positive bool, significand uint64, startingExponent int32) (float64, error) {
	r.index++
	positiveExponent := true
	switch r.peekOrNull() {
	case '+':
		r.index++
	case '-':
		r.index++
		positiveExponent = false
	}
	b, ok := r.next()
	if !ok {
		return 0, r.error(errEOFValue)
	}
	if !isDigit(b) {
		return 0, r.error(errInvalidNumber)
	}
	exponent := int32(b - '0')
	for isDigit(r.peekOrNull()) {
		digit := int32(r.peekOrNull() - '0')
		r.index++
		if exponent >= math.MaxInt32/10 && (exponent > math.MaxInt32/10 || digit > math.MaxInt32%10) {
			if significand != 0 && positiveExponent {
				return 0, r.error(errNumberOutOfRange)
			}
			for isDigit(r.peekOrNull()) {
				r.index++
			}
			if positive {
				return 0, nil
			}
			return math.Copysign(0, -1), nil
		}
		exponent = exponent*10 + digit
	}
	final := int64(startingExponent) - int64(exponent)
	if positiveExponent {
		final = int64(startingExponent) + int64(exponent)
	}
	return r.f64FromParts(positive, significand, int32(max(math.MinInt32, min(math.MaxInt32, final))))
}

var serdePow10 = func() (table [309]float64) {
	for i := range table {
		table[i], _ = strconv.ParseFloat("1e"+strconv.Itoa(i), 64)
	}
	return table
}()

func (r *serdeReader) f64FromParts(positive bool, significand uint64, exponent int32) (float64, error) {
	f := float64(significand)
	for {
		abs := int64(exponent)
		if abs < 0 {
			abs = -abs
		}
		if abs < int64(len(serdePow10)) && exponent != math.MinInt32 {
			if exponent >= 0 {
				f *= serdePow10[abs]
				if math.IsInf(f, 0) {
					return 0, r.error(errNumberOutOfRange)
				}
			} else {
				f /= serdePow10[abs]
			}
			break
		}
		if f == 0 {
			break
		}
		if exponent >= 0 {
			return 0, r.error(errNumberOutOfRange)
		}
		f /= 1e308
		exponent += 308
	}
	if positive {
		return f, nil
	}
	return -f, nil
}

func (r *serdeReader) parseStr() (string, error) {
	var scratch []byte
	copied := false
	start := r.index
	for {
		for r.index < len(r.data) {
			b := r.data[r.index]
			if b == '"' || b == '\\' || b < 0x20 {
				break
			}
			r.index++
		}
		if r.index == len(r.data) {
			return "", r.error(errEOFString)
		}
		switch r.data[r.index] {
		case '"':
			text := r.data[start:r.index]
			if copied {
				scratch = append(scratch, text...)
				text = scratch
			}
			r.index++
			if !utf8.Valid(text) {
				valid := 0
				for valid < len(text) {
					c, size := utf8.DecodeRune(text[valid:])
					if c == utf8.RuneError && size == 1 {
						break
					}
					valid += size
				}
				line, column := r.positionOf(r.index)
				return "", &serdeError{message: errInvalidCodePoint, line: line, column: max(0, column-(len(text)-valid))}
			}
			return string(text), nil
		case '\\':
			scratch = append(scratch, r.data[start:r.index]...)
			copied = true
			r.index++
			var err error
			if scratch, err = r.parseEscape(scratch); err != nil {
				return "", err
			}
			start = r.index
		default:
			r.index++
			return "", r.error(errControlCharacter)
		}
	}
}

func (r *serdeReader) parseEscape(scratch []byte) ([]byte, error) {
	b, ok := r.next()
	if !ok {
		return nil, r.error(errEOFString)
	}
	switch b {
	case '"', '\\', '/':
		return append(scratch, b), nil
	case 'b':
		return append(scratch, '\b'), nil
	case 'f':
		return append(scratch, '\f'), nil
	case 'n':
		return append(scratch, '\n'), nil
	case 'r':
		return append(scratch, '\r'), nil
	case 't':
		return append(scratch, '\t'), nil
	case 'u':
		return r.parseUnicodeEscape(scratch)
	}
	return nil, r.error(errInvalidEscape)
}

func (r *serdeReader) decodeHexEscape() (rune, error) {
	if len(r.data)-r.index < 4 {
		r.index = len(r.data)
		return 0, r.error(errEOFString)
	}
	value := rune(0)
	valid := true
	for _, b := range r.data[r.index : r.index+4] {
		switch {
		case isDigit(b):
			value = value<<4 | rune(b-'0')
		case b >= 'a' && b <= 'f':
			value = value<<4 | rune(b-'a'+10)
		case b >= 'A' && b <= 'F':
			value = value<<4 | rune(b-'A'+10)
		default:
			valid = false
		}
	}
	r.index += 4
	if !valid {
		return 0, r.error(errInvalidEscape)
	}
	return value, nil
}

func (r *serdeReader) peekOrEOF() (byte, error) {
	b, ok := r.peek()
	if !ok {
		return 0, r.error(errEOFString)
	}
	return b, nil
}

func (r *serdeReader) parseUnicodeEscape(scratch []byte) ([]byte, error) {
	n, err := r.decodeHexEscape()
	if err != nil {
		return nil, err
	}
	if n >= 0xDC00 && n <= 0xDFFF {
		return nil, r.error(errLoneSurrogate)
	}
	if n < 0xD800 || n > 0xDBFF {
		return utf8.AppendRune(scratch, n), nil
	}
	for _, want := range []byte{'\\', 'u'} {
		b, err := r.peekOrEOF()
		if err != nil {
			return nil, err
		}
		r.index++
		if b != want {
			return nil, r.error(errEndOfHexEscape)
		}
	}
	n2, err := r.decodeHexEscape()
	if err != nil {
		return nil, err
	}
	if n2 < 0xDC00 || n2 > 0xDFFF {
		return nil, r.error(errLoneSurrogate)
	}
	return utf8.AppendRune(scratch, ((n-0xD800)<<10|(n2-0xDC00))+0x10000), nil
}

func (r *serdeReader) ignoreStr() error {
	for {
		for r.index < len(r.data) {
			b := r.data[r.index]
			if b == '"' || b == '\\' || b < 0x20 {
				break
			}
			r.index++
		}
		if r.index == len(r.data) {
			return r.error(errEOFString)
		}
		switch r.data[r.index] {
		case '"':
			r.index++
			return nil
		case '\\':
			r.index++
			b, ok := r.next()
			if !ok {
				return r.error(errEOFString)
			}
			switch b {
			case '"', '\\', '/', 'b', 'f', 'n', 'r', 't':
			case 'u':
				if _, err := r.decodeHexEscape(); err != nil {
					return err
				}
			default:
				return r.error(errInvalidEscape)
			}
		default:
			return r.error(errControlCharacter)
		}
	}
}

func (r *serdeReader) ignoreInteger() error {
	b, _ := r.next()
	switch {
	case b == '0':
		if isDigit(r.peekOrNull()) {
			return r.peekError(errInvalidNumber)
		}
	case b >= '1' && b <= '9':
		for isDigit(r.peekOrNull()) {
			r.index++
		}
	default:
		return r.error(errInvalidNumber)
	}
	if c := r.peekOrNull(); c == '.' {
		r.index++
		if !isDigit(r.peekOrNull()) {
			return r.peekError(errInvalidNumber)
		}
		for isDigit(r.peekOrNull()) {
			r.index++
		}
	}
	if c := r.peekOrNull(); c == 'e' || c == 'E' {
		r.index++
		if c := r.peekOrNull(); c == '+' || c == '-' {
			r.index++
		}
		if b, _ := r.next(); !isDigit(b) {
			return r.error(errInvalidNumber)
		}
		for isDigit(r.peekOrNull()) {
			r.index++
		}
	}
	return nil
}

func (r *serdeReader) ignoreValue() error {
	var stack []byte
	var enclosing byte
	for {
		b, ok := r.whitespace()
		if !ok {
			return r.peekError(errEOFValue)
		}
		var frame byte
		switch b {
		case 'n':
			r.index++
			if err := r.parseIdent("ull"); err != nil {
				return err
			}
		case 't':
			r.index++
			if err := r.parseIdent("rue"); err != nil {
				return err
			}
		case 'f':
			r.index++
			if err := r.parseIdent("alse"); err != nil {
				return err
			}
		case '-':
			r.index++
			if err := r.ignoreInteger(); err != nil {
				return err
			}
		case '"':
			r.index++
			if err := r.ignoreStr(); err != nil {
				return err
			}
		case '[', '{':
			if enclosing != 0 {
				stack = append(stack, enclosing)
				enclosing = 0
			}
			r.index++
			frame = b
		default:
			if !isDigit(b) {
				return r.peekError(errExpectedValue)
			}
			if err := r.ignoreInteger(); err != nil {
				return err
			}
		}
		acceptComma := false
		if frame == 0 {
			switch {
			case enclosing != 0:
				frame, enclosing, acceptComma = enclosing, 0, true
			case len(stack) > 0:
				frame, stack, acceptComma = stack[len(stack)-1], stack[:len(stack)-1], true
			default:
				return nil
			}
		}
		for {
			b, ok := r.whitespace()
			if !ok {
				if frame == '[' {
					return r.peekError(errEOFList)
				}
				return r.peekError(errEOFObject)
			}
			if b == ',' && acceptComma {
				r.index++
				break
			}
			if !(b == ']' && frame == '[' || b == '}' && frame == '{') {
				if !acceptComma {
					break
				}
				if frame == '[' {
					return r.peekError(errExpectedListEnd)
				}
				return r.peekError(errExpectedObjectEnd)
			}
			r.index++
			if len(stack) == 0 {
				return nil
			}
			frame, stack = stack[len(stack)-1], stack[:len(stack)-1]
			acceptComma = true
		}
		if frame == '{' {
			switch b, ok := r.whitespace(); {
			case !ok:
				return r.peekError(errEOFObject)
			case b != '"':
				return r.peekError(errKeyMustBeString)
			}
			r.index++
			if err := r.ignoreStr(); err != nil {
				return err
			}
			switch b, ok := r.whitespace(); {
			case !ok:
				return r.peekError(errEOFObject)
			case b != ':':
				return r.peekError(errExpectedColon)
			}
			r.index++
		}
		enclosing = frame
	}
}

func (r *serdeReader) hasNextElement(first *bool) (bool, error) {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return false, r.peekError(errEOFList)
	case b == ']':
		return false, nil
	case *first:
		*first = false
		return true, nil
	case b != ',':
		return false, r.peekError(errExpectedListEnd)
	}
	r.index++
	switch b, ok := r.whitespace(); {
	case !ok:
		return false, r.peekError(errEOFValue)
	case b == ']':
		return false, r.peekError(errTrailingComma)
	}
	return true, nil
}

func (r *serdeReader) hasNextKey(first *bool) (bool, error) {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return false, r.peekError(errEOFObject)
	case b == '}':
		return false, nil
	case *first:
		*first = false
		if b != '"' {
			return false, r.peekError(errKeyMustBeString)
		}
		return true, nil
	case b != ',':
		return false, r.peekError(errExpectedObjectEnd)
	}
	r.index++
	switch b, ok := r.whitespace(); {
	case !ok:
		return false, r.peekError(errEOFValue)
	case b == '}':
		return false, r.peekError(errTrailingComma)
	case b != '"':
		return false, r.peekError(errKeyMustBeString)
	}
	return true, nil
}

func (r *serdeReader) mapKey() (string, error) {
	r.index++
	return r.parseStr()
}

func (r *serdeReader) objectColon() error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFObject)
	case b != ':':
		return r.peekError(errExpectedColon)
	}
	r.index++
	return nil
}

func (r *serdeReader) endSeq() error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFList)
	case b == ']':
		r.index++
		return nil
	case b == ',':
		r.index++
		if b, ok := r.whitespace(); ok && b == ']' {
			return r.peekError(errTrailingComma)
		}
	}
	return r.peekError(errTrailingChars)
}

func (r *serdeReader) endMap() error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFObject)
	case b == '}':
		r.index++
		return nil
	case b == ',':
		return r.peekError(errTrailingComma)
	}
	return r.peekError(errTrailingChars)
}

func (r *serdeReader) compound(open byte, visit func() error) error {
	if err := r.enter(); err != nil {
		return err
	}
	err := visit()
	r.depth++
	var end error
	if open == '[' {
		end = r.endSeq()
	} else {
		end = r.endMap()
	}
	if err != nil {
		return err
	}
	return end
}

func stringUnexpected(text string) string {
	return "string " + debugQuote(text)
}

func boolUnexpected(value bool) string {
	return "boolean `" + strconv.FormatBool(value) + "`"
}

func (r *serdeReader) peekInvalidType(expected string) error {
	var err error
	switch b := r.peekOrNull(); {
	case b == 'n':
		r.index++
		if err := r.parseIdent("ull"); err != nil {
			return err
		}
		err = invalidType("null", expected)
	case b == 't' || b == 'f':
		r.index++
		if err := r.parseIdent(map[byte]string{'t': "rue", 'f': "alse"}[b]); err != nil {
			return err
		}
		err = invalidType(boolUnexpected(b == 't'), expected)
	case b == '-' || isDigit(b):
		if b == '-' {
			r.index++
		}
		n, err2 := r.parseInteger(b != '-')
		if err2 != nil {
			return err2
		}
		err = invalidType(n.unexpected(), expected)
	case b == '"':
		r.index++
		text, err2 := r.parseStr()
		if err2 != nil {
			return err2
		}
		err = invalidType(stringUnexpected(text), expected)
	case b == '[':
		err = invalidType("sequence", expected)
	case b == '{':
		err = invalidType("map", expected)
	default:
		err = r.peekError(errExpectedValue)
	}
	return r.fix(err)
}

type serdeContent struct {
	kind   byte
	b      bool
	number serdeNumber
	s      string
	keys   []string
	items  []*serdeContent
	raw    []byte
}

func (c *serdeContent) unexpected() string {
	switch c.kind {
	case 'n':
		return "null"
	case 'b':
		return boolUnexpected(c.b)
	case '0':
		return c.number.unexpected()
	case 's':
		return stringUnexpected(c.s)
	case '[':
		return "sequence"
	}
	return "map"
}

func (r *serdeReader) any() (*serdeContent, error) {
	b, ok := r.whitespace()
	if !ok {
		return nil, r.peekError(errEOFValue)
	}
	start := r.index
	content, err := r.anyValue(b)
	if err != nil {
		return nil, r.fix(err)
	}
	content.raw = r.data[start:r.index]
	return content, nil
}

func (r *serdeReader) anyValue(b byte) (*serdeContent, error) {
	switch {
	case b == 'n':
		r.index++
		return &serdeContent{kind: 'n'}, r.parseIdent("ull")
	case b == 't':
		r.index++
		return &serdeContent{kind: 'b', b: true}, r.parseIdent("rue")
	case b == 'f':
		r.index++
		return &serdeContent{kind: 'b'}, r.parseIdent("alse")
	case b == '-' || isDigit(b):
		if b == '-' {
			r.index++
		}
		n, err := r.parseInteger(b != '-')
		return &serdeContent{kind: '0', number: n}, err
	case b == '"':
		r.index++
		text, err := r.parseStr()
		return &serdeContent{kind: 's', s: text}, err
	case b == '[':
		content := &serdeContent{kind: '['}
		return content, r.compound('[', func() error {
			first := true
			for {
				more, err := r.hasNextElement(&first)
				if err != nil || !more {
					return err
				}
				item, err := r.any()
				if err != nil {
					return err
				}
				content.items = append(content.items, item)
			}
		})
	case b == '{':
		content := &serdeContent{kind: '{'}
		return content, r.compound('{', func() error {
			first := true
			for {
				more, err := r.hasNextKey(&first)
				if err != nil || !more {
					return err
				}
				key, err := r.mapKey()
				if err != nil {
					return err
				}
				if err := r.objectColon(); err != nil {
					return err
				}
				item, err := r.any()
				if err != nil {
					return err
				}
				content.keys = append(content.keys, key)
				content.items = append(content.items, item)
			}
		})
	}
	return nil, r.peekError(errExpectedValue)
}

type serdeField struct {
	name     string
	index    int
	optional bool
}

type serdeStruct struct {
	name   string
	fields []serdeField
}

func structSpec(t reflect.Type, name string) serdeStruct {
	spec := serdeStruct{name: name}
	for _, field := range structFieldSpecs(t) {
		spec.fields = append(spec.fields, serdeField{name: field.name, index: field.index, optional: field.optional || field.nullable})
	}
	return spec
}

func (s serdeStruct) lookup(key string) int {
	for i, field := range s.fields {
		if field.name == key {
			return i
		}
	}
	return -1
}

func (s serdeStruct) seqExpected() string {
	if len(s.fields) == 1 {
		return s.name + " with 1 element"
	}
	return s.name + " with " + strconv.Itoa(len(s.fields)) + " elements"
}

func (s serdeStruct) finish(seen []bool) error {
	for i, field := range s.fields {
		if !seen[i] && !field.optional {
			return missingField(field.name)
		}
	}
	return nil
}

func enumOf(t reflect.Type) (serdeEnum, bool) {
	if t.Implements(serdeEnumType) {
		return reflect.Zero(t).Interface().(serdeEnumerated).serdeEnum(), true
	}
	return serdeEnum{}, false
}

func numberExpected(t reflect.Type) string {
	switch t.Kind() {
	case reflect.Float32, reflect.Float64:
		return "f" + strconv.Itoa(t.Bits())
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return "i" + strconv.Itoa(t.Bits())
	}
	return "u" + strconv.Itoa(t.Bits())
}

func setNumber(v reflect.Value, n serdeNumber) error {
	expected := numberExpected(v.Type())
	switch v.Kind() {
	case reflect.Float32, reflect.Float64:
		switch n.kind {
		case 'u':
			v.SetFloat(float64(n.u))
		case 'i':
			v.SetFloat(float64(n.i))
		default:
			v.SetFloat(n.f)
		}
		return nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		switch {
		case n.kind == 'f':
			return invalidType(n.unexpected(), expected)
		case n.kind == 'u' && n.u > uint64(math.MaxInt64>>(64-v.Type().Bits())):
			return invalidValue(n.unexpected(), expected)
		case n.kind == 'u':
			v.SetInt(int64(n.u))
		case v.OverflowInt(n.i):
			return invalidValue(n.unexpected(), expected)
		default:
			v.SetInt(n.i)
		}
		return nil
	}
	switch {
	case n.kind == 'f':
		return invalidType(n.unexpected(), expected)
	case n.kind == 'i' || v.OverflowUint(n.u):
		return invalidValue(n.unexpected(), expected)
	}
	v.SetUint(n.u)
	return nil
}

func (r *serdeReader) decode(v reflect.Value) error {
	t := v.Type()
	if t == rawMessageType {
		content, err := r.any()
		if err != nil {
			return err
		}
		v.SetBytes(bytes.Clone(content.raw))
		return nil
	}
	if enum, ok := enumOf(t); ok {
		switch {
		case t.Kind() == reflect.String:
			return r.decodeUnitEnum(v, enum)
		case enum.untagged:
			content, err := r.any()
			if err != nil {
				return err
			}
			return decodeUntagged(content, v, enum)
		}
		return r.decodeTagged(v, enum)
	}
	switch t.Kind() {
	case reflect.Interface:
		content, err := r.any()
		if err != nil {
			return err
		}
		return setAny(v, content.raw)
	case reflect.Pointer:
		return r.decodeOption(v)
	case reflect.String:
		return r.deserializeStr("a string", func(text string) error {
			v.SetString(text)
			return nil
		})
	case reflect.Bool:
		return r.decodeBool(v)
	case reflect.Slice:
		return r.decodeSeq(v)
	case reflect.Map:
		return r.decodeMap(v)
	case reflect.Struct:
		return r.decodeStruct(v, structSpec(t, "struct "+t.Name()))
	}
	return r.decodeNumber(v)
}

func (r *serdeReader) decodeOption(v reflect.Value) error {
	if b, ok := r.whitespace(); ok && b == 'n' {
		r.index++
		if err := r.parseIdent("ull"); err != nil {
			return err
		}
		v.SetZero()
		return nil
	}
	if v.Kind() != reflect.Pointer {
		return r.decode(v)
	}
	target := reflect.New(v.Type().Elem())
	if err := r.decode(target.Elem()); err != nil {
		return err
	}
	v.Set(target)
	return nil
}

func (r *serdeReader) deserializeStr(expected string, visit func(string) error) error {
	b, ok := r.whitespace()
	if !ok {
		return r.peekError(errEOFValue)
	}
	if b != '"' {
		return r.peekInvalidType(expected)
	}
	r.index++
	text, err := r.parseStr()
	if err != nil {
		return err
	}
	return r.fix(visit(text))
}

func (r *serdeReader) decodeBool(v reflect.Value) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b == 't':
		r.index++
		v.SetBool(true)
		return r.parseIdent("rue")
	case b == 'f':
		r.index++
		v.SetBool(false)
		return r.parseIdent("alse")
	}
	return r.peekInvalidType("a boolean")
}

func (r *serdeReader) decodeNumber(v reflect.Value) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b == '-' || isDigit(b):
		if b == '-' {
			r.index++
		}
		n, err := r.parseInteger(b != '-')
		if err != nil {
			return err
		}
		return r.fix(setNumber(v, n))
	}
	return r.peekInvalidType(numberExpected(v.Type()))
}

func (r *serdeReader) decodeSeq(v reflect.Value) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b != '[':
		return r.peekInvalidType("a sequence")
	}
	items := reflect.MakeSlice(v.Type(), 0, 0)
	err := r.compound('[', func() error {
		first := true
		for {
			more, err := r.hasNextElement(&first)
			if err != nil || !more {
				return err
			}
			item := reflect.New(v.Type().Elem()).Elem()
			if err := r.decode(item); err != nil {
				return err
			}
			items = reflect.Append(items, item)
		}
	})
	v.Set(items)
	return r.fix(err)
}

func (r *serdeReader) decodeMap(v reflect.Value) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b != '{':
		return r.peekInvalidType("a map")
	}
	entries := reflect.MakeMap(v.Type())
	err := r.compound('{', func() error {
		first := true
		for {
			more, err := r.hasNextKey(&first)
			if err != nil || !more {
				return err
			}
			key, err := r.mapKey()
			if err != nil {
				return err
			}
			if err := r.objectColon(); err != nil {
				return err
			}
			item := reflect.New(v.Type().Elem()).Elem()
			if err := r.decode(item); err != nil {
				return err
			}
			entries.SetMapIndex(reflect.ValueOf(key).Convert(v.Type().Key()), item)
		}
	})
	v.Set(entries)
	return r.fix(err)
}

func (r *serdeReader) decodeField(v reflect.Value, field serdeField) error {
	if field.optional {
		return r.decodeOption(v.Field(field.index))
	}
	return r.decode(v.Field(field.index))
}

func (r *serdeReader) decodeStruct(v reflect.Value, spec serdeStruct) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b == '[':
		return r.fix(r.compound('[', func() error {
			first := true
			for i, field := range spec.fields {
				more, err := r.hasNextElement(&first)
				if err != nil {
					return err
				}
				if !more {
					if !field.optional {
						return invalidLength(i, spec.seqExpected())
					}
					continue
				}
				if err := r.decodeField(v, field); err != nil {
					return err
				}
			}
			return nil
		}))
	case b == '{':
		return r.fix(r.compound('{', func() error {
			seen := make([]bool, len(spec.fields))
			first := true
			for {
				more, err := r.hasNextKey(&first)
				if err != nil {
					return err
				}
				if !more {
					return spec.finish(seen)
				}
				key, err := r.mapKey()
				if err != nil {
					return err
				}
				i := spec.lookup(key)
				if i >= 0 && seen[i] {
					return duplicateField(key)
				}
				if err := r.objectColon(); err != nil {
					return err
				}
				if i < 0 {
					if err := r.ignoreValue(); err != nil {
						return err
					}
					continue
				}
				if err := r.decodeField(v, spec.fields[i]); err != nil {
					return err
				}
				seen[i] = true
			}
		}))
	}
	return r.peekInvalidType(spec.name)
}

func variantIndex(enum serdeEnum, text string) (int, error) {
	for i, variant := range enum.variants {
		if variant == text {
			return i, nil
		}
	}
	return 0, unknownVariant(text, enum.variants...)
}

func (r *serdeReader) decodeUnitEnum(v reflect.Value, enum serdeEnum) error {
	visit := func(text string) error {
		if _, err := variantIndex(enum, text); err != nil {
			return err
		}
		v.SetString(text)
		return nil
	}
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b == '"':
		return r.deserializeStr("variant identifier", visit)
	case b != '{':
		return r.peekError(errExpectedValue)
	}
	if err := r.enter(); err != nil {
		return err
	}
	err := r.unitVariantMap(visit)
	r.depth++
	if err != nil {
		return err
	}
	b, ok = r.whitespace()
	switch {
	case !ok:
		return r.error(errEOFObject)
	case b != '}':
		return r.error(errExpectedValue)
	}
	r.index++
	return nil
}

func (r *serdeReader) unitVariantMap(visit func(string) error) error {
	b, ok := r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFObject)
	case b == '}':
		return r.peekError(errExpectedValue)
	case b != '"':
		return r.peekError(errKeyMustBeString)
	}
	key, err := r.mapKey()
	if err != nil {
		return err
	}
	if err := visit(key); err != nil {
		return r.fix(err)
	}
	if err := r.objectColon(); err != nil {
		return err
	}
	b, ok = r.whitespace()
	switch {
	case !ok:
		return r.peekError(errEOFValue)
	case b == 'n':
		r.index++
		return r.parseIdent("ull")
	}
	return r.peekInvalidType("unit")
}

func (r *serdeReader) decodeTagged(v reflect.Value, enum serdeEnum) error {
	expected := "internally tagged enum " + enum.name
	b, ok := r.whitespace()
	if !ok {
		return r.peekError(errEOFValue)
	}
	tag := -1
	var body *serdeContent
	identifier := func() error {
		return r.deserializeStr("variant identifier", func(text string) error {
			index, err := variantIndex(enum, text)
			tag = index
			return err
		})
	}
	var err error
	switch b {
	case '[':
		body = &serdeContent{kind: '['}
		err = r.compound('[', func() error {
			first := true
			more, err := r.hasNextElement(&first)
			if err != nil {
				return err
			}
			if !more {
				return missingField(enum.tag)
			}
			if err := identifier(); err != nil {
				return err
			}
			for {
				more, err := r.hasNextElement(&first)
				if err != nil || !more {
					return err
				}
				item, err := r.any()
				if err != nil {
					return err
				}
				body.items = append(body.items, item)
			}
		})
	case '{':
		body = &serdeContent{kind: '{'}
		err = r.compound('{', func() error {
			first := true
			for {
				more, err := r.hasNextKey(&first)
				if err != nil {
					return err
				}
				if !more {
					if tag < 0 {
						return missingField(enum.tag)
					}
					return nil
				}
				key, err := r.mapKey()
				if err != nil {
					return err
				}
				if key == enum.tag {
					if tag >= 0 {
						return duplicateField(enum.tag)
					}
					if err := r.objectColon(); err != nil {
						return err
					}
					if err := identifier(); err != nil {
						return err
					}
					continue
				}
				if err := r.objectColon(); err != nil {
					return err
				}
				item, err := r.any()
				if err != nil {
					return err
				}
				body.keys = append(body.keys, key)
				body.items = append(body.items, item)
			}
		})
	default:
		content, err := r.anyValue(b)
		if err != nil {
			return r.fix(err)
		}
		return r.fix(invalidType(content.unexpected(), expected))
	}
	if err != nil {
		return r.fix(err)
	}
	return decodeTaggedVariant(body, v, enum, tag)
}

func decodeTaggedVariant(body *serdeContent, v reflect.Value, enum serdeEnum, tag int) error {
	field := v.Field(tag)
	variant := reflect.New(field.Type().Elem())
	field.Set(variant)
	t := variant.Elem().Type()
	if t.NumField() == 0 {
		if body.kind == '[' && len(body.items) > 0 {
			return invalidLength(len(body.items), elementsExpected(0, "sequence"))
		}
		return nil
	}
	return decodeContentStruct(body, variant.Elem(), structSpec(t, "struct variant "+enum.name+"::"+v.Type().Field(tag).Name))
}

func decodeUntagged(content *serdeContent, v reflect.Value, enum serdeEnum) error {
	for i := range v.NumField() {
		variant := reflect.New(v.Field(i).Type().Elem())
		if decodeContent(content, variant.Elem()) == nil {
			v.SetZero()
			v.Field(i).Set(variant)
			return nil
		}
	}
	return untaggedMismatch(enum.name)
}

func decodeContent(c *serdeContent, v reflect.Value) error {
	t := v.Type()
	if t == rawMessageType {
		v.SetBytes(bytes.Clone(c.raw))
		return nil
	}
	if enum, ok := enumOf(t); ok {
		switch {
		case t.Kind() == reflect.String:
			return decodeContentUnitEnum(c, v, enum)
		case enum.untagged:
			return decodeUntagged(c, v, enum)
		}
		return decodeContentTagged(c, v, enum)
	}
	switch t.Kind() {
	case reflect.Interface:
		return setAny(v, c.raw)
	case reflect.Pointer:
		return decodeContentOption(c, v)
	case reflect.String:
		if c.kind != 's' {
			return invalidType(c.unexpected(), "a string")
		}
		v.SetString(c.s)
		return nil
	case reflect.Bool:
		if c.kind != 'b' {
			return invalidType(c.unexpected(), "a boolean")
		}
		v.SetBool(c.b)
		return nil
	case reflect.Slice:
		if c.kind != '[' {
			return invalidType(c.unexpected(), "a sequence")
		}
		items := reflect.MakeSlice(t, len(c.items), len(c.items))
		for i, item := range c.items {
			if err := decodeContent(item, items.Index(i)); err != nil {
				return err
			}
		}
		v.Set(items)
		return nil
	case reflect.Map:
		if c.kind != '{' {
			return invalidType(c.unexpected(), "a map")
		}
		entries := reflect.MakeMap(t)
		for i, item := range c.items {
			value := reflect.New(t.Elem()).Elem()
			if err := decodeContent(item, value); err != nil {
				return err
			}
			entries.SetMapIndex(reflect.ValueOf(c.keys[i]).Convert(t.Key()), value)
		}
		v.Set(entries)
		return nil
	case reflect.Struct:
		spec := structSpec(t, "struct "+t.Name())
		if c.kind != '[' && c.kind != '{' {
			return invalidType(c.unexpected(), spec.name)
		}
		return decodeContentStruct(c, v, spec)
	}
	if c.kind != '0' || c.number.kind == 'f' && v.Kind() != reflect.Float32 && v.Kind() != reflect.Float64 {
		return invalidType(c.unexpected(), numberExpected(t))
	}
	return setNumber(v, c.number)
}

func decodeContentOption(c *serdeContent, v reflect.Value) error {
	if c.kind == 'n' {
		v.SetZero()
		return nil
	}
	if v.Kind() != reflect.Pointer {
		return decodeContent(c, v)
	}
	target := reflect.New(v.Type().Elem())
	if err := decodeContent(c, target.Elem()); err != nil {
		return err
	}
	v.Set(target)
	return nil
}

func decodeContentField(c *serdeContent, v reflect.Value, field serdeField) error {
	if field.optional {
		return decodeContentOption(c, v.Field(field.index))
	}
	return decodeContent(c, v.Field(field.index))
}

func decodeContentStruct(c *serdeContent, v reflect.Value, spec serdeStruct) error {
	if c.kind == '[' {
		for i, field := range spec.fields {
			if i >= len(c.items) {
				if !field.optional {
					return invalidLength(i, spec.seqExpected())
				}
				continue
			}
			if err := decodeContentField(c.items[i], v, field); err != nil {
				return err
			}
		}
		if len(c.items) > len(spec.fields) {
			return invalidLength(len(c.items), elementsExpected(len(spec.fields), "sequence"))
		}
		return nil
	}
	seen := make([]bool, len(spec.fields))
	for k, key := range c.keys {
		i := spec.lookup(key)
		if i < 0 {
			continue
		}
		if seen[i] {
			return duplicateField(key)
		}
		if err := decodeContentField(c.items[k], v, spec.fields[i]); err != nil {
			return err
		}
		seen[i] = true
	}
	return spec.finish(seen)
}

func decodeContentUnitEnum(c *serdeContent, v reflect.Value, enum serdeEnum) error {
	var name *serdeContent
	var value *serdeContent
	switch c.kind {
	case '{':
		if len(c.items) != 1 {
			return invalidValue("map", "map with a single key")
		}
		name = &serdeContent{kind: 's', s: c.keys[0]}
		value = c.items[0]
	case 's':
		name = c
	default:
		return invalidType(c.unexpected(), "string or map")
	}
	if _, err := variantIndex(enum, name.s); err != nil {
		return err
	}
	if value != nil && value.kind != 'n' && !(value.kind == '{' && len(value.items) == 0) {
		return invalidType(value.unexpected(), "unit")
	}
	v.SetString(name.s)
	return nil
}

func decodeContentTagged(c *serdeContent, v reflect.Value, enum serdeEnum) error {
	identifier := func(item *serdeContent) (int, error) {
		switch {
		case item.kind == 's':
			return variantIndex(enum, item.s)
		case item.kind == '0' && item.number.kind == 'u' && item.number.u < uint64(len(enum.variants)):
			return int(item.number.u), nil
		case item.kind == '0' && item.number.kind == 'u':
			return 0, invalidValue(item.unexpected(), "variant index 0 <= i < "+strconv.Itoa(len(enum.variants)))
		}
		return 0, invalidType(item.unexpected(), "variant identifier")
	}
	switch c.kind {
	case '[':
		if len(c.items) == 0 {
			return missingField(enum.tag)
		}
		tag, err := identifier(c.items[0])
		if err != nil {
			return err
		}
		return decodeTaggedVariant(&serdeContent{kind: '[', items: c.items[1:]}, v, enum, tag)
	case '{':
		tag := -1
		body := &serdeContent{kind: '{'}
		for i, key := range c.keys {
			if key != enum.tag {
				body.keys = append(body.keys, key)
				body.items = append(body.items, c.items[i])
				continue
			}
			if tag >= 0 {
				return duplicateField(enum.tag)
			}
			index, err := identifier(c.items[i])
			if err != nil {
				return err
			}
			tag = index
		}
		if tag < 0 {
			return missingField(enum.tag)
		}
		return decodeTaggedVariant(body, v, enum, tag)
	}
	return invalidType(c.unexpected(), "internally tagged enum "+enum.name)
}

func setAny(v reflect.Value, raw []byte) error {
	value, err := sock.ParseJSON(raw)
	if err != nil {
		return err
	}
	if value == nil {
		v.SetZero()
		return nil
	}
	v.Set(reflect.ValueOf(value))
	return nil
}

func serdeFloat(f float64) string {
	if f != f || f > 1.7976931348623157e308 || f < -1.7976931348623157e308 {
		return "null"
	}
	sci := strconv.FormatFloat(f, 'e', -1, 64)
	sign := ""
	if strings.HasPrefix(sci, "-") {
		sign = "-"
		sci = sci[1:]
	}
	mantissa, expText, _ := strings.Cut(sci, "e")
	exp, _ := strconv.Atoi(expText)
	digits := strings.Replace(mantissa, ".", "", 1)
	if digits == "0" {
		return sign + "0.0"
	}
	length := len(digits)
	kk := exp + 1
	k := kk - length
	switch {
	case k >= 0 && kk <= 16:
		return sign + digits + strings.Repeat("0", k) + ".0"
	case kk > 0 && kk <= 16:
		return sign + digits[:kk] + "." + digits[kk:]
	case kk > -5 && kk <= 0:
		return sign + "0." + strings.Repeat("0", -kk) + digits
	case length == 1:
		return sign + digits + "e" + exponent(kk-1)
	default:
		return sign + digits[:1] + "." + digits[1:] + "e" + exponent(kk-1)
	}
}

func exponent(e int) string {
	if e > 0 {
		return "+" + strconv.Itoa(e)
	}
	return strconv.Itoa(e)
}
