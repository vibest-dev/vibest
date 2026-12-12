package cli

import (
	"testing"

	"github.com/vibest-dev/vibest/go/sock"
)

func integrationOf(id, name string) any {
	return sock.NewObject().Set("id", id).Set("name", name).Set("methods", []any{}).Set("connections", []any{})
}

func TestResolvesIntegrationsByIDThenUniqueName(t *testing.T) {
	list := []any{integrationOf("typesafe-ai", "Typesafe"), integrationOf("a", "Same"), integrationOf("b", "Same")}
	for _, target := range []string{"typesafe-ai/", "typesafe"} {
		found, err := resolveIntegration(list, target)
		if err != nil || stringAt(found, "id") != "typesafe-ai" {
			t.Fatalf("%q: %v %v", target, found, err)
		}
	}
	if _, err := resolveIntegration(list, "same"); err == nil || err.Error() != "AmbiguousName: integration name \"same\" matches a, b" {
		t.Fatal(err)
	}
	if _, err := resolveIntegration(list, "x"); err == nil || err.Error() != "IntegrationNotFound: no integration x" {
		t.Fatal(err)
	}
}
