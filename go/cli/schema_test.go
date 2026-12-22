package cli

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"
)

type jsonSchema = map[string]any

type schemaDocument struct {
	root    jsonSchema
	outputs map[string]jsonSchema
}

func readJSONFile(t *testing.T, path string) map[string]any {
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var value map[string]any
	if err := json.Unmarshal(data, &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func answerSchema(operation map[string]any) jsonSchema {
	content := object(object(object(operation["responses"])["200"])["content"])
	if body := object(content["application/json"]); body != nil {
		return object(body["schema"])
	}
	event := object(object(content["text/event-stream"])["schema"])
	return object(object(object(event["properties"])["data"])["contentSchema"])
}

func loadOutputSchemas(t *testing.T) schemaDocument {
	own := readJSONFile(t, "testdata/output_schemas.json")
	contract := readJSONFile(t, "../../packages/protocol/openapi.json")
	outputs := map[string]jsonSchema{}
	for name, schema := range object(own["outputs"]) {
		outputs[name] = object(schema)
	}
	for _, methods := range object(contract["paths"]) {
		for _, operation := range object(methods) {
			if schema := answerSchema(object(operation)); schema != nil {
				outputs[object(operation)["operationId"].(string)] = schema
			}
		}
	}
	root := jsonSchema{"$defs": own["$defs"], "components": contract["components"]}
	return schemaDocument{root: root, outputs: outputs}
}

func (d schemaDocument) resolve(ref string) jsonSchema {
	var node any = d.root
	for _, key := range strings.Split(strings.TrimPrefix(ref, "#/"), "/") {
		node = node.(map[string]any)[strings.ReplaceAll(strings.ReplaceAll(key, "~1", "/"), "~0", "~")]
	}
	return node.(map[string]any)
}

func (d schemaDocument) validate(schema jsonSchema, value any, at string) error {
	if ref, ok := schema["$ref"].(string); ok {
		return d.validate(d.resolve(ref), value, at)
	}
	if err := checkType(schema["type"], value, at); err != nil {
		return err
	}
	if options, ok := schema["enum"].([]any); ok && !containsJSON(options, value) {
		return fmt.Errorf("%s: %s is not one of %s", at, compactJSON(value), compactJSON(options))
	}
	if constant, ok := schema["const"]; ok && compactJSON(constant) != compactJSON(value) {
		return fmt.Errorf("%s: %s is not %s", at, compactJSON(value), compactJSON(constant))
	}
	if options, ok := schema["anyOf"].([]any); ok {
		if err := d.anyOf(options, value, at); err != nil {
			return err
		}
	}
	if options, ok := schema["oneOf"].([]any); ok {
		if err := d.anyOf(options, value, at); err != nil {
			return err
		}
	}
	for _, part := range asList(schema["allOf"]) {
		if err := d.validate(part.(map[string]any), value, at); err != nil {
			return err
		}
	}
	switch typed := value.(type) {
	case map[string]any:
		return d.validateObject(schema, typed, at)
	case []any:
		return d.validateArray(schema, typed, at)
	}
	return nil
}

func (d schemaDocument) anyOf(options []any, value any, at string) error {
	var reasons []string
	for _, option := range options {
		err := d.validate(option.(map[string]any), value, at)
		if err == nil {
			return nil
		}
		reasons = append(reasons, err.Error())
	}
	return fmt.Errorf("%s: matches no variant:\n  %s", at, strings.Join(reasons, "\n  "))
}

func (d schemaDocument) validateObject(schema jsonSchema, value map[string]any, at string) error {
	for _, name := range asList(schema["required"]) {
		if _, ok := value[name.(string)]; !ok {
			return fmt.Errorf("%s: %s is missing", at, name)
		}
	}
	properties, _ := schema["properties"].(map[string]any)
	patterns, _ := schema["patternProperties"].(map[string]any)
	keys := make([]string, 0, len(value))
	for key := range value {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		where := at + "." + key
		if property, ok := properties[key]; ok {
			if err := d.validate(property.(map[string]any), value[key], where); err != nil {
				return err
			}
			continue
		}
		matched := false
		for pattern, property := range patterns {
			if regexp.MustCompile(pattern).MatchString(key) {
				matched = true
				if err := d.validate(property.(map[string]any), value[key], where); err != nil {
					return err
				}
			}
		}
		if matched {
			continue
		}
		switch additional := schema["additionalProperties"].(type) {
		case bool:
			if !additional {
				return fmt.Errorf("%s: no such field in the stated type", where)
			}
		case map[string]any:
			if err := d.validate(additional, value[key], where); err != nil {
				return err
			}
		}
	}
	return nil
}

func (d schemaDocument) validateArray(schema jsonSchema, value []any, at string) error {
	if least, ok := schema["minItems"].(float64); ok && float64(len(value)) < least {
		return fmt.Errorf("%s: %d items, fewer than %v", at, len(value), least)
	}
	prefix := asList(schema["prefixItems"])
	for i, item := range value {
		where := fmt.Sprintf("%s[%d]", at, i)
		if i < len(prefix) {
			if err := d.validate(prefix[i].(map[string]any), item, where); err != nil {
				return err
			}
			continue
		}
		if items, ok := schema["items"].(map[string]any); ok {
			if err := d.validate(items, item, where); err != nil {
				return err
			}
		}
	}
	return nil
}

func checkType(declared any, value any, at string) error {
	if declared == nil {
		return nil
	}
	for _, name := range asList(declared) {
		if isJSONType(name.(string), value) {
			return nil
		}
	}
	if name, ok := declared.(string); ok && isJSONType(name, value) {
		return nil
	}
	return fmt.Errorf("%s: %s is not %v", at, compactJSON(value), declared)
}

func isJSONType(name string, value any) bool {
	switch name {
	case "null":
		return value == nil
	case "boolean":
		_, ok := value.(bool)
		return ok
	case "string":
		_, ok := value.(string)
		return ok
	case "number":
		_, ok := value.(float64)
		return ok
	case "integer":
		number, ok := value.(float64)
		return ok && number == math.Trunc(number)
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		_, ok := value.([]any)
		return ok
	}
	return false
}

func asList(value any) []any {
	list, _ := value.([]any)
	return list
}

func containsJSON(options []any, value any) bool {
	for _, option := range options {
		if compactJSON(option) == compactJSON(value) {
			return true
		}
	}
	return false
}

func TestEveryFixedShapeInTheOutputSchemasIsClosed(t *testing.T) {
	var walk func(node any, at string)
	walk = func(node any, at string) {
		switch typed := node.(type) {
		case map[string]any:
			if _, fixed := typed["properties"]; fixed && typed["additionalProperties"] != false {
				t.Errorf("%s has fixed fields and accepts others", at)
			}
			for key, child := range typed {
				walk(child, at+"/"+key)
			}
		case []any:
			for i, child := range typed {
				walk(child, fmt.Sprintf("%s/%d", at, i))
			}
		}
	}
	schemas := loadOutputSchemas(t)
	walk(schemas.root, "#")
	for name, schema := range schemas.outputs {
		walk(schema, name)
	}
}

func TestACLIOwnShapeRefusesAFieldItDoesNotState(t *testing.T) {
	schemas := loadOutputSchemas(t)
	for name, printed := range map[string]string{
		"ProjectCloned": `{"projectId":"prj_1","directory":"/repo","environmentId":"00000000-0000-4000-8000-000000000002"}`,
		"Status":        `{"client":{"version":"1","command":["vibest"]},"server":null,"load":null,"runtimes":null}`,
	} {
		if err := schemas.printedAs(name, printed); err == nil {
			t.Errorf("%s accepted %s", name, printed)
		}
	}
	if err := schemas.printedAs("ProjectCloned", `{"projectId":"prj_1","directory":"/repo"}`); err != nil {
		t.Error(err)
	}
}
