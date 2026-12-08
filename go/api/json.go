package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"sync"

	"github.com/vibest-dev/vibest/go/sock"
)

type Float float64

func (f Float) MarshalJSON() ([]byte, error) {
	return []byte(sock.FormatFloat(float64(f))), nil
}

type fieldSpec struct {
	index    int
	name     string
	optional bool
	nullable bool
}

var rawMessageType = reflect.TypeFor[json.RawMessage]()

var fieldCache sync.Map

func structFieldSpecs(t reflect.Type) []fieldSpec {
	if cached, ok := fieldCache.Load(t); ok {
		return cached.([]fieldSpec)
	}
	specs := make([]fieldSpec, 0, t.NumField())
	for i := range t.NumField() {
		field := t.Field(i)
		name, options, _ := strings.Cut(field.Tag.Get("json"), ",")
		specs = append(specs, fieldSpec{
			index:    i,
			name:     name,
			optional: options == "omitzero",
			nullable: field.Tag.Get("vibest") == "nullable" || field.Type.Kind() == reflect.Pointer,
		})
	}
	fieldCache.Store(t, specs)
	return specs
}

func marshalStruct(v any) ([]byte, error) {
	value := reflect.ValueOf(v)
	var out bytes.Buffer
	out.WriteByte('{')
	for _, spec := range structFieldSpecs(value.Type()) {
		field := value.Field(spec.index)
		if spec.optional && field.IsZero() {
			continue
		}
		encoded, err := marshalField(field, spec)
		if err != nil {
			return nil, err
		}
		if out.Len() > 1 {
			out.WriteByte(',')
		}
		key, _ := json.Marshal(spec.name)
		out.Write(key)
		out.WriteByte(':')
		out.Write(encoded)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

func marshalField(field reflect.Value, spec fieldSpec) ([]byte, error) {
	if !spec.nullable && field.Type() != rawMessageType && field.IsZero() {
		switch field.Kind() {
		case reflect.Slice:
			return []byte("[]"), nil
		case reflect.Map:
			return []byte("{}"), nil
		}
	}
	return json.Marshal(field.Interface())
}

func isJSONNull(data []byte) bool {
	return string(bytes.TrimSpace(data)) == "null"
}

func decodeObject(data []byte) (map[string]json.RawMessage, error) {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(data, &object); err != nil {
		return nil, err
	}
	if object == nil {
		return nil, errors.New("invalid type: null, expected a map")
	}
	return object, nil
}

func unmarshalStruct(data []byte, v any) error {
	object, err := decodeObject(data)
	if err != nil {
		return err
	}
	value := reflect.ValueOf(v).Elem()
	value.SetZero()
	for _, spec := range structFieldSpecs(value.Type()) {
		field := value.Field(spec.index)
		raw, present := object[spec.name]
		required := !spec.optional && !spec.nullable
		switch {
		case !present && required:
			return errors.New("missing field `" + spec.name + "`")
		case !present:
			continue
		case isJSONNull(raw) && field.Type() == rawMessageType && !spec.optional:
			field.SetBytes(append([]byte(nil), raw...))
			continue
		case isJSONNull(raw) && required:
			return errors.New("invalid type: null, field `" + spec.name + "`")
		case isJSONNull(raw):
			continue
		}
		if err := json.Unmarshal(raw, field.Addr().Interface()); err != nil {
			return err
		}
	}
	return nil
}

func marshalTagged(key, tag string, variant any) ([]byte, error) {
	body, err := json.Marshal(variant)
	if err != nil {
		return nil, err
	}
	encodedKey, _ := json.Marshal(key)
	encodedTag, _ := json.Marshal(tag)
	out := append([]byte{'{'}, encodedKey...)
	out = append(out, ':')
	out = append(out, encodedTag...)
	if len(body) > 2 {
		out = append(out, ',')
	}
	return append(out, body[1:]...), nil
}

func readTag(data []byte, key string) (string, error) {
	object, err := decodeObject(data)
	if err != nil {
		return "", err
	}
	raw, ok := object[key]
	if !ok {
		return "", errors.New("missing field `" + key + "`")
	}
	var tag string
	if err := json.Unmarshal(raw, &tag); err != nil {
		return "", err
	}
	return tag, nil
}

func decodeVariant[T any](data []byte) (*T, bool) {
	if isJSONNull(data) {
		return nil, false
	}
	target := new(T)
	if json.Unmarshal(data, target) != nil {
		return nil, false
	}
	return target, true
}

func decodeEnum(data []byte, target *string, values ...string) error {
	var text string
	if err := json.Unmarshal(data, &text); err != nil {
		return err
	}
	for _, value := range values {
		if text == value {
			*target = text
			return nil
		}
	}
	return unknownVariant(text, values...)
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
	return errors.New("unknown variant `" + variant + "`, " + tail)
}

func untaggedMismatch(name string) error {
	return errors.New("data did not match any variant of untagged enum " + name)
}

func emptyEnum(name string) error {
	return errors.New(name + " has no variant set")
}
