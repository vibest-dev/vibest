package sock

import (
	"fmt"
	"os"
	"time"
)

func WalkTrace(event string, started time.Time) {
	file, err := os.OpenFile("/tmp/vibest-walk-trace.log", os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o666)
	if err != nil {
		return
	}
	defer file.Close()
	fmt.Fprintf(file, "%d vibest/%d [%d ms] %s\n", time.Now().UnixMilli(), os.Getpid(), time.Since(started).Milliseconds(), event)
}
