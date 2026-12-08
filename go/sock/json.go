package sock

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
)

type Object struct {
	keys   []string
	values map[string]any
}

func NewObject() *Object {
	return &Object{values: map[string]any{}}
}

func (o *Object) Set(key string, value any) *Object {
	if _, ok := o.values[key]; !ok {
		o.keys = append(o.keys, key)
	}
	o.values[key] = value
	return o
}

func (o *Object) Get(key string) (any, bool) {
	if o == nil {
		return nil, false
	}
	value, ok := o.values[key]
	return value, ok
}

func (o *Object) Remove(key string) (any, bool) {
	value, ok := o.values[key]
	if !ok {
		return nil, false
	}
	delete(o.values, key)
	for i, k := range o.keys {
		if k == key {
			o.keys = append(o.keys[:i:i], o.keys[i+1:]...)
			break
		}
	}
	return value, true
}

func (o *Object) Keys() []string {
	if o == nil {
		return nil
	}
	return o.keys
}

func (o *Object) Len() int {
	if o == nil {
		return 0
	}
	return len(o.keys)
}

func (o *Object) MarshalJSON() ([]byte, error) {
	return []byte(JSON(o)), nil
}

func (o *Object) UnmarshalJSON(data []byte) error {
	value, err := ParseJSON(data)
	if err != nil {
		return err
	}
	object, ok := value.(*Object)
	if !ok {
		return errors.New("invalid type: expected a map")
	}
	*o = *object
	return nil
}

func ParseJSON(data []byte) (any, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	value, err := decodeValue(decoder)
	if err != nil {
		return nil, err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, errors.New("trailing characters")
	}
	return value, nil
}

func decodeValue(decoder *json.Decoder) (any, error) {
	token, err := decoder.Token()
	if err != nil {
		return nil, err
	}
	switch t := token.(type) {
	case json.Delim:
		switch t {
		case '{':
			object := NewObject()
			for decoder.More() {
				keyToken, err := decoder.Token()
				if err != nil {
					return nil, err
				}
				value, err := decodeValue(decoder)
				if err != nil {
					return nil, err
				}
				object.Set(keyToken.(string), value)
			}
			_, err := decoder.Token()
			return object, err
		case '[':
			array := []any{}
			for decoder.More() {
				value, err := decodeValue(decoder)
				if err != nil {
					return nil, err
				}
				array = append(array, value)
			}
			_, err := decoder.Token()
			return array, err
		}
		return nil, errors.New("unexpected delimiter")
	default:
		return t, nil
	}
}

func Normalize(value any) any {
	switch v := value.(type) {
	case nil, bool, string, json.Number, *Object, []any:
		return v
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	parsed, err := ParseJSON(data)
	if err != nil {
		return nil
	}
	return parsed
}

func JSON(value any) string {
	var out strings.Builder
	writeJSON(&out, Normalize(value), "", false)
	return out.String()
}

func PrettyJSON(value any) string {
	var out strings.Builder
	writeJSON(&out, Normalize(value), "", true)
	return out.String()
}

func writeJSON(out *strings.Builder, value any, indent string, pretty bool) {
	switch v := value.(type) {
	case nil:
		out.WriteString("null")
	case bool:
		out.WriteString(strconv.FormatBool(v))
	case string:
		WriteJSONString(out, v)
	case json.Number:
		out.WriteString(FormatNumber(string(v)))
	case []any:
		if len(v) == 0 {
			out.WriteString("[]")
			return
		}
		inner := indent + "  "
		out.WriteByte('[')
		for i, item := range v {
			if i > 0 {
				out.WriteByte(',')
			}
			if pretty {
				out.WriteString("\n" + inner)
			}
			writeJSON(out, Normalize(item), inner, pretty)
		}
		if pretty {
			out.WriteString("\n" + indent)
		}
		out.WriteByte(']')
	case *Object:
		if v.Len() == 0 {
			out.WriteString("{}")
			return
		}
		inner := indent + "  "
		out.WriteByte('{')
		for i, key := range v.keys {
			if i > 0 {
				out.WriteByte(',')
			}
			if pretty {
				out.WriteString("\n" + inner)
			}
			WriteJSONString(out, key)
			out.WriteByte(':')
			if pretty {
				out.WriteByte(' ')
			}
			writeJSON(out, Normalize(v.values[key]), inner, pretty)
		}
		if pretty {
			out.WriteString("\n" + indent)
		}
		out.WriteByte('}')
	default:
		writeJSON(out, Normalize(v), indent, pretty)
	}
}

func WriteJSONString(out *strings.Builder, s string) {
	const hex = "0123456789abcdef"
	out.WriteByte('"')
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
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
			if c < 0x20 {
				out.WriteString("\\" + "u00")
				out.WriteByte(hex[c>>4])
				out.WriteByte(hex[c&0xf])
			} else {
				out.WriteByte(c)
			}
		}
	}
	out.WriteByte('"')
}

func FormatNumber(text string) string {
	if strings.IndexAny(text, ".eE") < 0 && text != "-0" {
		if _, err := strconv.ParseInt(text, 10, 64); err == nil {
			return text
		}
		if _, err := strconv.ParseUint(text, 10, 64); err == nil {
			return text
		}
	}
	f, err := strconv.ParseFloat(text, 64)
	if err != nil {
		return text
	}
	return FormatFloat(f)
}

func FormatFloat(f float64) string {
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
