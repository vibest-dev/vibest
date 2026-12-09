package cli

import (
	"reflect"
	"testing"
)

func TestParsesEnvFilesIntoSecretNames(t *testing.T) {
	got := parseDotEnv("# comment\nexport STRIPE_KEY=\"sk_live_123\"\nEMPTY=\nDB_URL='postgres://x'\nnot a line\n")
	want := []envEntry{{"stripe-key", "sk_live_123"}, {"empty", ""}, {"db-url", "postgres://x"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%q", got)
	}
}
