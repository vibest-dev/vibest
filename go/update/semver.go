package update

import (
	"math/big"
	"strconv"
	"strings"
)

func parseStrictSemver(text string) (prerelease string, ok bool) {
	rest, ok := strictNumber(text)
	if !ok || !strings.HasPrefix(rest, ".") {
		return "", false
	}
	if rest, ok = strictNumber(rest[1:]); !ok || !strings.HasPrefix(rest, ".") {
		return "", false
	}
	if rest, ok = strictNumber(rest[1:]); !ok {
		return "", false
	}
	if after, found := strings.CutPrefix(rest, "-"); found {
		prerelease, rest, ok = strictIdentifiers(after, true)
		if !ok || prerelease == "" {
			return "", false
		}
	}
	if after, found := strings.CutPrefix(rest, "+"); found {
		var build string
		build, rest, ok = strictIdentifiers(after, false)
		if !ok || build == "" {
			return "", false
		}
	}
	return prerelease, rest == ""
}

func strictNumber(input string) (string, bool) {
	length := 0
	for length < len(input) && isDigit(input[length]) {
		length++
	}
	if length == 0 || (length > 1 && input[0] == '0') {
		return "", false
	}
	if _, err := strconv.ParseUint(input[:length], 10, 64); err != nil {
		return "", false
	}
	return input[length:], true
}

func strictIdentifiers(input string, prerelease bool) (string, string, bool) {
	accumulated, segment, nonDigit := 0, 0, false
	for {
		index := accumulated + segment
		if index < len(input) && (isASCIILetter(input[index]) || input[index] == '-') {
			segment++
			nonDigit = true
			continue
		}
		if index < len(input) && isDigit(input[index]) {
			segment++
			continue
		}
		atDot := index < len(input) && input[index] == '.'
		if segment == 0 {
			if accumulated == 0 && !atDot {
				return "", input, true
			}
			return "", "", false
		}
		if prerelease && segment > 1 && !nonDigit && input[accumulated] == '0' {
			return "", "", false
		}
		accumulated += segment
		if !atDot {
			return input[:accumulated], input[accumulated:], true
		}
		accumulated++
		segment, nonDigit = 0, false
	}
}

func isDigit(b byte) bool {
	return b >= '0' && b <= '9'
}

func isASCIILetter(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func isASCIIAlnum(b byte) bool {
	return isDigit(b) || isASCIILetter(b)
}

type looseVersion struct {
	major, minor, patch uint64
	prerelease          string
	hasPrerelease       bool
}

func takeUint(input string) (uint64, string, bool) {
	length := 0
	for length < len(input) && isDigit(input[length]) {
		length++
	}
	if length == 0 {
		return 0, "", false
	}
	value, err := strconv.ParseUint(input[:length], 10, 64)
	if err != nil {
		return 0, "", false
	}
	return value, input[length:], true
}

func parseLooseSemver(input string) (looseVersion, bool) {
	for index := 0; index < len(input); index++ {
		if !isDigit(input[index]) {
			continue
		}
		if version, ok := parseLooseAt(input[index:]); ok {
			return version, true
		}
	}
	return looseVersion{}, false
}

func parseLooseAt(input string) (looseVersion, bool) {
	var version looseVersion
	var rest string
	var ok bool
	if version.major, rest, ok = takeUint(input); !ok || !strings.HasPrefix(rest, ".") {
		return version, false
	}
	if version.minor, rest, ok = takeUint(rest[1:]); !ok || !strings.HasPrefix(rest, ".") {
		return version, false
	}
	if version.patch, rest, ok = takeUint(rest[1:]); !ok {
		return version, false
	}
	if after, found := strings.CutPrefix(rest, "-"); found {
		length := 0
		for length < len(after) && (isASCIIAlnum(after[length]) || after[length] == '.' || after[length] == '-') {
			length++
		}
		if length > 0 {
			version.prerelease, version.hasPrerelease = after[:length], true
		}
	}
	return version, true
}

func compareUint(a, b uint64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

func isNumericIdentifier(ident string) bool {
	if ident == "" {
		return false
	}
	for i := 0; i < len(ident); i++ {
		if !isDigit(ident[i]) {
			return false
		}
	}
	return true
}

func parseU128(ident string) (*big.Int, bool) {
	value, ok := new(big.Int).SetString(ident, 10)
	return value, ok && value.BitLen() <= 128
}

func compareIdentifiers(left, right string) int {
	leftNumeric, rightNumeric := isNumericIdentifier(left), isNumericIdentifier(right)
	if leftNumeric && rightNumeric {
		a, okA := parseU128(left)
		b, okB := parseU128(right)
		if okA && okB {
			return a.Cmp(b)
		}
	}
	if leftNumeric != rightNumeric {
		if leftNumeric {
			return -1
		}
		return 1
	}
	return strings.Compare(left, right)
}

func comparePrerelease(left looseVersion, right looseVersion) int {
	switch {
	case !left.hasPrerelease && !right.hasPrerelease:
		return 0
	case !left.hasPrerelease:
		return 1
	case !right.hasPrerelease:
		return -1
	}
	leftParts := strings.Split(left.prerelease, ".")
	rightParts := strings.Split(right.prerelease, ".")
	for i := 0; i < len(leftParts) && i < len(rightParts); i++ {
		if order := compareIdentifiers(leftParts[i], rightParts[i]); order != 0 {
			return order
		}
	}
	return compareUint(uint64(len(leftParts)), uint64(len(rightParts)))
}

func CompareVersions(left, right string) int {
	a, okA := parseLooseSemver(left)
	b, okB := parseLooseSemver(right)
	if !okA || !okB {
		return 0
	}
	if order := compareUint(a.major, b.major); order != 0 {
		return order
	}
	if order := compareUint(a.minor, b.minor); order != 0 {
		return order
	}
	if order := compareUint(a.patch, b.patch); order != 0 {
		return order
	}
	return comparePrerelease(a, b)
}
