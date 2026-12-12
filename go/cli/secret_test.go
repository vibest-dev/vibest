package cli

import (
	"reflect"
	"strings"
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

func TestSecretHasTellsAMissingSecretFromAFailedCall(t *testing.T) {
	h := newHarness(t, false)
	listed := spawnScriptedServer(t, h.sock, ok200(`{"data":[{"name":"stripe-key"}],"cursor":{}}`))
	missing := h.run(t, []string{"secret", "has", "stripe-key", "gone"})
	listed.wait(t)
	if missing.Code != 1 || missing.Stdout != `{"stripe-key":true,"gone":false}`+"\n" || missing.Stderr != "SecretNotFound: no secret named gone\n" {
		t.Errorf("%+v", missing)
	}
	spawnScriptedServer(t, h.sock, reply("503 Service Unavailable", `{"_tag":"ServiceUnavailable","message":"the secret store is locked"}`))
	failed := h.run(t, []string{"secret", "has", "stripe-key"})
	if failed.Code != 1 || failed.Stdout != "" || !strings.HasPrefix(failed.Stderr, "ServiceUnavailable: the secret store is locked") {
		t.Errorf("%+v", failed)
	}
}
