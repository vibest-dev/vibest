package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"

	"github.com/vibest-dev/vibest/go/sock"
)

type union struct {
	tag      string
	variants []string
}

type unionType interface{ union() union }

func Decode(data []byte, out any) error {
	if !sock.ValidJSONText(data, 127) {
		return errors.New("invalid JSON")
	}
	return decodeValue(bytes.TrimSpace(data), reflect.ValueOf(out).Elem(), false)
}

func decodeValue(raw json.RawMessage, v reflect.Value, inUnion bool) error {
	t := v.Type()
	if t == rawMessageType || t.Kind() == reflect.Interface {
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			return err
		}
		if t == rawMessageType {
			v.SetBytes(bytes.Clone(raw))
			return nil
		}
		parsed, err := sock.ParseJSON(raw)
		if err != nil {
			return err
		}
		if parsed == nil {
			v.SetZero()
		} else {
			v.Set(reflect.ValueOf(parsed))
		}
		return nil
	}
	if raw[0] == 'n' {
		if t.Kind() != reflect.Pointer {
			return fmt.Errorf("unexpected null for %s", t)
		}
		v.SetZero()
		return nil
	}
	if u, ok := v.Addr().Interface().(unionType); ok {
		return decodeUnion(raw, v, u.union(), inUnion)
	}
	switch t.Kind() {
	case reflect.Pointer:
		item := reflect.New(t.Elem())
		if err := decodeValue(raw, item.Elem(), inUnion); err != nil {
			return err
		}
		v.Set(item)
	case reflect.Struct:
		fields, err := members(raw)
		if err != nil {
			return err
		}
		return decodeStruct(fields, raw[0] == '[', v, inUnion)
	case reflect.Slice:
		var list []json.RawMessage
		if err := json.Unmarshal(raw, &list); err != nil {
			return err
		}
		items := reflect.MakeSlice(t, len(list), len(list))
		for i, item := range list {
			if err := decodeValue(item, items.Index(i), inUnion); err != nil {
				return err
			}
		}
		v.Set(items)
	case reflect.Map:
		if raw[0] != '{' {
			return fmt.Errorf("expected object for %s", t)
		}
		fields, err := members(raw)
		if err != nil {
			return err
		}
		entries := reflect.MakeMap(t)
		for _, field := range fields {
			item := reflect.New(t.Elem()).Elem()
			if err := decodeValue(field.raw, item, inUnion); err != nil {
				return err
			}
			entries.SetMapIndex(reflect.ValueOf(field.name).Convert(t.Key()), item)
		}
		v.Set(entries)
	default:
		return json.Unmarshal(raw, v.Addr().Interface())
	}
	return nil
}

type member struct {
	name string
	raw  json.RawMessage
}

func members(raw json.RawMessage) ([]member, error) {
	if raw[0] != '{' && raw[0] != '[' {
		return nil, errors.New("expected object or array")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	if _, err := dec.Token(); err != nil {
		return nil, err
	}
	var fields []member
	for dec.More() {
		var field member
		if raw[0] == '{' {
			key, err := dec.Token()
			if err != nil {
				return nil, err
			}
			field.name = key.(string)
		}
		if err := dec.Decode(&field.raw); err != nil {
			return nil, err
		}
		fields = append(fields, field)
	}
	return fields, nil
}

func decodeStruct(fields []member, positional bool, v reflect.Value, inUnion bool) error {
	specs := structFieldSpecs(v.Type())
	seen := make([]bool, len(specs))
	for i, field := range fields {
		if positional {
			if i >= len(specs) {
				return fmt.Errorf("too many fields for %s", v.Type())
			}
		} else {
			i = slices.IndexFunc(specs, func(s fieldSpec) bool { return s.name == field.name })
			if i < 0 {
				continue
			}
			if seen[i] {
				return fmt.Errorf("duplicate field %q", field.name)
			}
		}
		seen[i] = true
		spec := specs[i]
		target := v.Field(spec.index)
		if field.raw[0] == 'n' && (spec.optional || spec.nullable) {
			target.SetZero()
			continue
		}
		if err := decodeValue(field.raw, target, inUnion); err != nil {
			return err
		}
	}
	for i, spec := range specs {
		if !seen[i] && !spec.optional && !spec.nullable {
			return fmt.Errorf("missing field %q", spec.name)
		}
	}
	return nil
}

func decodeUnion(raw json.RawMessage, v reflect.Value, u union, nested bool) error {
	if v.Kind() == reflect.String {
		return decodeStringEnum(raw, v, u, nested)
	}
	if !nested {
		var content any
		if err := json.Unmarshal(raw, &content); err != nil {
			return err
		}
	}
	if u.tag == "" {
		for i := range v.NumField() {
			candidate := reflect.New(v.Field(i).Type().Elem())
			if decodeValue(raw, candidate.Elem(), true) == nil {
				v.SetZero()
				v.Field(i).Set(candidate)
				return nil
			}
		}
		return fmt.Errorf("no matching %s variant", v.Type())
	}
	fields, err := members(raw)
	if err != nil {
		return err
	}
	positional := raw[0] == '['
	index := -1
	var body []member
	for i, field := range fields {
		if (positional && i != 0) || (!positional && field.name != u.tag) {
			body = append(body, field)
			continue
		}
		if index >= 0 {
			return fmt.Errorf("duplicate field %q", u.tag)
		}
		if nested && field.raw[0] >= '0' && field.raw[0] <= '9' {
			if err := json.Unmarshal(field.raw, &index); err != nil {
				return err
			}
		} else {
			var name string
			if err := json.Unmarshal(field.raw, &name); err != nil {
				return err
			}
			index = slices.Index(u.variants, name)
		}
		if index < 0 || index >= len(u.variants) {
			return fmt.Errorf("unknown %s variant", v.Type())
		}
	}
	if index < 0 {
		return fmt.Errorf("missing field %q", u.tag)
	}
	candidate := reflect.New(v.Field(index).Type().Elem())
	if err := decodeStruct(body, positional, candidate.Elem(), true); err != nil {
		return err
	}
	v.SetZero()
	v.Field(index).Set(candidate)
	return nil
}

func decodeStringEnum(raw json.RawMessage, v reflect.Value, u union, nested bool) error {
	var name string
	if raw[0] == '{' {
		fields, err := members(raw)
		if err != nil || len(fields) != 1 {
			return fmt.Errorf("invalid %s", v.Type())
		}
		value := fields[0].raw
		emptyObject := value[0] == '{' && len(bytes.TrimSpace(value[1:len(value)-1])) == 0
		if value[0] != 'n' && !(nested && emptyObject) {
			return fmt.Errorf("invalid %s", v.Type())
		}
		name = fields[0].name
	} else if err := json.Unmarshal(raw, &name); err != nil {
		return err
	}
	if !slices.Contains(u.variants, name) {
		return fmt.Errorf("unknown %s %q", v.Type(), name)
	}
	v.SetString(name)
	return nil
}
