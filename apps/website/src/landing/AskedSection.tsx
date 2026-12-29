import { Link } from "@tanstack/react-router"

export const AskedSection = () => (
  <section className="wrap asked">
    <div className="head">
      <h2>Before you install</h2>
    </div>
    <dl>
      <div>
        <dt>What does it cost?</dt>
        <dd>Nothing. Vibest is open source under Apache 2.0. You pay for your coding agents as you do now.</dd>
      </div>
      <div>
        <dt>Which coding agents, in which version?</dt>
        <dd>
          Claude Code 2.1.333, Pi 0.84.3, Antigravity 1.5.20 and OpenCode 2.4.5, or newer, and Grok Build.{" "}
          <code>vibest doctor</code> tells you what is too old or not signed in.
        </dd>
      </div>
      <div>
        <dt>My coding agent has subagents. What is different?</dt>
        <dd>
          An agent that Vibest starts can be any of the five coding agents. It has its own terminal that you can open
          and type into, it can write to the others, and it keeps working when you close the window.
        </dd>
      </div>
      <div>
        <dt>Does my code leave my machine?</dt>
        <dd>
          Vibest keeps sessions, messages and replies on your machine. Your coding agents talk to their own providers,
          with your sign-in. If you connect a second machine, the connection between the two is encrypted.
        </dd>
      </div>
      <div>
        <dt>What may agents do without asking me?</dt>
        <dd>
          They run shell commands without asking first, and there is no sandbox. Pick a folder where you would let an
          agent work alone. A plugin of yours can refuse a command before it runs.
        </dd>
      </div>
      <div>
        <dt>Do I need Git?</dt>
        <dd>
          No, but it helps. In a Git repository with at least one commit, each agent that another one starts gets its
          own worktree. In a plain folder they all share your files, so give each writer different ones.
        </dd>
      </div>
      <div>
        <dt>How many agents run at once?</dt>
        <dd>
          As many as you and your agents start, unless you set a limit. This one, in <code>~/.vibest/vibest.json</code>,
          is for four: <code>{`"concurrency": [{ "max": 4 }]`}</code>. The next ones wait for a free place.
        </dd>
      </div>
      <div>
        <dt>How do I stop an agent?</dt>
        <dd>
          Ask your agent to, or run <code>vibest stop</code> with its id. Its folder, changes, branch and messages stay,
          and the next message starts it again. <code>vibest archive</code> ends it for good. In Git, it first saves
          what is not committed.
        </dd>
      </div>
      <div>
        <dt>How do I update or remove Vibest?</dt>
        <dd>
          <code>vibest upgrade</code> installs the newest version. To remove it, follow{" "}
          <Link to="/$page" params={{ page: "getting-started" }} hash="uninstall">
            Uninstall
          </Link>
          . Your projects and sessions stay in <code>~/.vibest</code> until you delete that folder.
        </dd>
      </div>
    </dl>
  </section>
)
