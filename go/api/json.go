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

func emptyEnum(name string) error {
	return errors.New(name + " has no variant set")
}
