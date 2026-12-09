package cli

import (
	"reflect"
	"testing"
)

func TestNumbersLinesLikeCatN(t *testing.T) {
	if got := numbered("a\nb\n"); got != "     1\ta\n     2\tb" {
		t.Fatalf("%q", got)
	}
	if got := numbered("a"); got != "     1\ta" {
		t.Fatalf("%q", got)
	}
}

func TestParsesEnvFilesIntoSecretNames(t *testing.T) {
	got := parseDotEnv("# comment\nexport STRIPE_KEY=\"sk_live_123\"\nEMPTY=\nDB_URL='postgres://x'\nnot a line\n")
	want := []envEntry{{"stripe-key", "sk_live_123"}, {"empty", ""}, {"db-url", "postgres://x"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%q", got)
	}
}
