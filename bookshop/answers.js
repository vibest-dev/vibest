  [/Use Vibest to start two agents/i, [
    {shell:'printf %s "$VIBEST_SESSION_ID" > /tmp/books-lead && vibest run --harness pi --title Layout -- "Locate the opening time and report to the lead"',words:'Ask about the layout'},
    {shell:'vibest run --harness pi --title Checks -- "Find the test command and report to the lead"',words:'Ask how to check it'},
    {say:'Layout and Checks are working on it.'}]],
  [/Locate the opening time/i, [{shell:'ls && cat hours.txt && vibest send "$(cat /tmp/books-lead)" -- "Layout found hours.txt with opening time 09:00."',words:'Read the hours and report'}, {say:'Opening time is 09:00 in hours.txt.'}]],
  [/Find the test command/i, [{shell:'cat README.md && git ls-files && vibest send "$(cat /tmp/books-lead)" -- "Checks found the command make check. No build needed."',words:'Read the build instructions and report'}, {say:'No build. Run make check.'}]],
  [/Layout found hours.txt|Checks found the command/i, [{say:'One report is in.'}]],
