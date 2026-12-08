package cli

import "strconv"

func itoa(n int) string {
	return strconv.Itoa(n)
}

func jaro(a, b string) float64 {
	ar, br := []rune(a), []rune(b)
	if len(ar) == 0 && len(br) == 0 {
		return 1
	}
	if len(ar) == 0 || len(br) == 0 {
		return 0
	}
	searchRange := max(len(ar), len(br)) / 2
	if searchRange > 0 {
		searchRange--
	}
	aFlags := make([]bool, len(ar))
	bFlags := make([]bool, len(br))
	matches := 0
	for i, ac := range ar {
		minBound := 0
		if i > searchRange {
			minBound = i - searchRange
		}
		maxBound := min(len(br), i+searchRange+1)
		for j := 0; j < maxBound; j++ {
			if minBound <= j && ac == br[j] && !bFlags[j] {
				aFlags[i], bFlags[j] = true, true
				matches++
				break
			}
		}
	}
	if matches == 0 {
		return 0
	}
	transpositions := 0
	j := 0
	for i, ac := range ar {
		if !aFlags[i] {
			continue
		}
		for j < len(br) && !bFlags[j] {
			j++
		}
		if j < len(br) {
			if ac != br[j] {
				transpositions++
			}
			j++
		}
	}
	transpositions /= 2
	m := float64(matches)
	return (m/float64(len(ar)) + m/float64(len(br)) + float64(matches-transpositions)/m) / 3
}

func didYouMean(value string, possible []string) []string {
	type candidate struct {
		confidence float64
		value      string
	}
	var candidates []candidate
	for _, pv := range possible {
		confidence := jaro(value, pv)
		if confidence <= 0.7 {
			continue
		}
		pos := len(candidates)
		for i, c := range candidates {
			if c.confidence > confidence {
				pos = i
				break
			}
		}
		candidates = append(candidates[:pos], append([]candidate{{confidence, pv}}, candidates[pos:]...)...)
	}
	out := make([]string, len(candidates))
	for i, c := range candidates {
		out[i] = c.value
	}
	return out
}
