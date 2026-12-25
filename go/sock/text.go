package sock

import (
	"strings"
	"unicode/utf8"
)

func LowerASCII(text string) string {
	lower := []byte(text)
	for i, b := range lower {
		if b >= 'A' && b <= 'Z' {
			lower[i] = b + 'a' - 'A'
		}
	}
	return string(lower)
}

func LossyUTF8(data []byte) string {
	if utf8.Valid(data) {
		return string(data)
	}
	var out strings.Builder
	for len(data) > 0 {
		r, size := utf8.DecodeRune(data)
		if r != utf8.RuneError || size > 1 {
			out.Write(data[:size])
			data = data[size:]
			continue
		}
		out.WriteRune(utf8.RuneError)
		data = data[invalidPrefix(data):]
	}
	return out.String()
}

func invalidPrefix(data []byte) int {
	width := 0
	switch b := data[0]; {
	case b >= 0xC2 && b <= 0xDF:
		width = 2
	case b >= 0xE0 && b <= 0xEF:
		width = 3
	case b >= 0xF0 && b <= 0xF4:
		width = 4
	default:
		return 1
	}
	lo, hi := byte(0x80), byte(0xBF)
	switch data[0] {
	case 0xE0:
		lo = 0xA0
	case 0xED:
		hi = 0x9F
	case 0xF0:
		lo = 0x90
	case 0xF4:
		hi = 0x8F
	}
	n := 1
	for n < width && n < len(data) && data[n] >= lo && data[n] <= hi {
		n++
		lo, hi = 0x80, 0xBF
	}
	return n
}
