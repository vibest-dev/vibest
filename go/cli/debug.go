package cli

import "github.com/vibest-dev/vibest/go/api"

func debugCommand() *Command {
	return &Command{
		Name:      "debug",
		About:     "Look inside vibestd",
		LongAbout: "Diagnostics of the running vibestd",
		Subcommands: []*Command{
			{
				Name:      "heap-dump",
				Operation: api.EndpointDebugHeapDump.ID,
				About:     "Write vibestd's JavaScript heap snapshot to a new file and print {path}",
				LongAbout: "Write vibestd's JavaScript heap snapshot in V8's format (open it in Chrome DevTools: Memory, Load) to a new file and print {path}, its absolute path. Without a path it goes to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot. It never overwrites a file.\n\nThe file holds everything in vibestd's memory, secrets included: it is created owner-only (0600) and must not be shared unredacted. Do not run it while agents are working: vibestd answers nothing while the snapshot is taken (about 2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap; 5 to 12 seconds and 2.5 to 3 GB for 250 MB), and meanwhile agents' tool calls are refused, a turn can be marked lost or not started and its reply not collected, a message being delivered can fail, and this machine's links to other machines can drop and reconnect. The files are large and nothing deletes them: delete them yourself when done.",
				Args: []*Arg{
					{ID: "path", Help: "The snapshot file; a relative path is taken from this directory. It must not exist yet", ValueName: "path"},
				},
				Run: debugHeapDump,
			},
		},
	}
}
