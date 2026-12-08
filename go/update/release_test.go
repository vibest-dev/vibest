package update

import (
	"reflect"
	"testing"
)

func TestChannelAndNewestSelectionMatchReference(t *testing.T) {
	released := []string{"0.1.0-beta.3", "0.1.0", "0.2.0-beta.1", "0.2.0-beta.10", "0.0.9", "junk"}
	expectNewest(t, Stable, released, "0.1.0", true)
	expectNewest(t, Beta, released, "0.2.0-beta.10", true)
	expectNewest(t, Beta, []string{"0.1.0-beta.3", "0.1.0"}, "0.1.0", true)
	expectNewest(t, Stable, []string{"0.0.1-beta.19"}, "", false)
	if ChannelOf("0.1.0") != Stable || ChannelOf("0.1.0-beta.3") != Beta || ChannelOf("0.0.2-dev") != Beta {
		t.Fatal("channel_of mismatch")
	}
}

func expectNewest(t *testing.T, channel Channel, versions []string, want string, wantOK bool) {
	t.Helper()
	got, ok := NewestIn(channel, versions)
	if got != want || ok != wantOK {
		t.Fatalf("NewestIn(%v, %v) = %q, %v; want %q, %v", channel, versions, got, ok, want, wantOK)
	}
}

func TestSemverOrderingHandlesDevAndPrereleases(t *testing.T) {
	cases := []struct {
		left, right string
		want        int
	}{
		{"0.0.2-dev", "0.0.2-beta.99", 1},
		{"0.0.2", "0.0.2-dev", 1},
		{"0.0.0-dev", "0.0.2-dev", -1},
		{"0.3.0-beta.10", "0.3.0-beta.2", 1},
		{"0.2.0-1", "0.2.0-alpha", -1},
		{"v1.0.0", "v1.0.1", -1},
		{"not-a-version", "1.0.0", 0},
	}
	for _, c := range cases {
		if got := CompareVersions(c.left, c.right); got != c.want {
			t.Errorf("CompareVersions(%q, %q) = %d, want %d", c.left, c.right, got, c.want)
		}
	}
	if !IsOutdated("0.1.0-beta.3", "0.1.0") || IsOutdated("0.1.0", "0.1.0") || IsOutdated("0.2.0", "0.1.0") || IsOutdated("", "0.1.0") {
		t.Fatal("IsOutdated mismatch")
	}
}

func TestExtractsAtomTagsAndCLIVersionOutput(t *testing.T) {
	xml := "\n            <entry><link href=\"https://github.com/vibest-dev/vibest/releases/tag/v0.2.0-beta.1\"/></entry>\n            <entry><link href=\"https://github.com/vibest-dev/vibest/releases/tag/v0.2.0\"/></entry>\n        "
	if got := ParseAtomTags(xml); !reflect.DeepEqual(got, []string{"0.2.0-beta.1", "0.2.0"}) {
		t.Fatalf("ParseAtomTags = %v", got)
	}
	for input, want := range map[string]string{"vibest v0.2.0-beta.10\n": "0.2.0-beta.10", "0.1.0": "0.1.0", "not a version": ""} {
		got, ok := ExtractVersionFromOutput(input)
		if ok != (want != "") || (ok && got != want) {
			t.Errorf("ExtractVersionFromOutput(%q) = %q, %v", input, got, ok)
		}
	}
}

func TestStrictSemverMatchesSemverCrate(t *testing.T) {
	valid := []string{"0.0.0", "1.2.3-beta.1", "1.2.3-0", "1.2.3-a.b-c", "1.2.3+build.01", "1.2.3-rc.1+b", "18446744073709551615.0.0"}
	invalid := []string{"", "1.0", "01.0.0", "1.00.0", "1.0.0-", "1.0.0+", "1.0.0-01", "1.0.0-a..b", "1.0.0 ", " 1.0.0", "v1.0.0", "1.0.0-.", "18446744073709551616.0.0", "1.0.0-a_b"}
	for _, value := range valid {
		if !IsSemver(value) {
			t.Errorf("IsSemver(%q) = false", value)
		}
	}
	for _, value := range invalid {
		if IsSemver(value) {
			t.Errorf("IsSemver(%q) = true", value)
		}
	}
	if got, ok := ExtractFirstSemver("vibest 1.2.3. and 4.5.6"); !ok || got != "1.2.3" {
		t.Fatalf("ExtractFirstSemver = %q, %v", got, ok)
	}
}

func TestUpdateNoticeRespectsOutdatedAndSuppression(t *testing.T) {
	got, ok := UpdateNoticeMessage("0.1.0", "0.2.0", false)
	if !ok || got != "vibest 0.2.0 is available (current: 0.1.0); update with: vibest update" {
		t.Fatalf("notice = %q, %v", got, ok)
	}
	if _, ok := UpdateNoticeMessage("0.2.0", "0.2.0", false); ok {
		t.Fatal("same version must not notify")
	}
	if _, ok := UpdateNoticeMessage("0.1.0", "0.2.0", true); ok {
		t.Fatal("suppressed must not notify")
	}
}

func probeVersions() []string {
	cores := []string{"0", "1", "01", "2", "10", "v1", "x"}
	prereleases := []string{"", "-1", "-2", "-alpha", "-beta.1", "-beta.10", "-beta.2", "-dev", "-0", "-01", "-a.b", "-a..b", "+build", "-rc.1+b", "-", ".", " "}
	versions := []string{"", "not-a-version", "1.0", "1", " 1.0.0", "1.0.0 ", "vibest v1.2.3"}
	for _, major := range cores {
		for _, minor := range []string{"0", "2", "10"} {
			for _, patch := range []string{"0", "1", "3"} {
				for _, prerelease := range prereleases {
					versions = append(versions, major+"."+minor+"."+patch+prerelease)
				}
			}
		}
	}
	return versions
}

func TestCompareVersionsGivesTheRecordedResultForEveryProbePair(t *testing.T) {
	versions := probeVersions()
	digest := uint64(0xcbf29ce484222325)
	var counts [3]int
	for _, left := range versions {
		for _, right := range versions {
			order := CompareVersions(left, right) + 1
			counts[order]++
			digest = (digest ^ uint64(order)) * 0x00000100000001b3
		}
	}
	if len(versions)*len(versions) != 1_162_084 {
		t.Fatalf("pairs = %d", len(versions)*len(versions))
	}
	if counts != [3]int{421_967, 318_150, 421_967} {
		t.Fatalf("counts = %v", counts)
	}
	if digest != 0xb399fe975e979cbd {
		t.Fatalf("digest = %#x", digest)
	}
}
