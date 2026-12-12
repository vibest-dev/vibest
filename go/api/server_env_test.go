package api

import (
	"slices"
	"testing"
)

func TestServerEnvLeavesOutTheVariablesASessionCarries(t *testing.T) {
	got := ServerEnv([]string{"HOME=/h", "PATH=/bin", "VIBEST_SESSION_ID=ses_1", "VIBEST_PROCESS_ID=7", "VIBEST_SECRETS_KEY=k", "CLAUDECODE=1", "PROVIDER_URL=x"})
	if !slices.Equal(got, []string{"HOME=/h", "PATH=/bin", "VIBEST_SECRETS_KEY=k", "PROVIDER_URL=x"}) {
		t.Fatal(got)
	}
}
