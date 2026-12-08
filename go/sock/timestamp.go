package sock

import "time"

func UTCNowISO() string {
	return FormatUTCISO(time.Now())
}

func FormatUTCISO(t time.Time) string {
	return t.UTC().Truncate(time.Millisecond).Format("2006-01-02T15:04:05.000Z")
}
