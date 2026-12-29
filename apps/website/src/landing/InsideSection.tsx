export const InsideSection = () => (
  <section className="wrap inside">
    <div className="shape">
      <div className="notch">
        <h2>A project keeps what the work{"\u00a0"}needs.</h2>
        <p>A project is a folder on your machine: a Git repository, several of them, or plain files.</p>
      </div>

      <article style={{ gridArea: "n" }}>
        <h3>Notes and memory</h3>
        <p>
          Your preferences, the state of the work and what was learned on the way are plain files. Every agent starts
          with your preferences and a list of what the project remembers, and opens the rest when it needs it. The files
          are in <code>~/.vibest</code>, not in your repository.
        </p>
        <div className="paper">
          <h4>preferences.md</h4>
          <p>Ask me before you add a package.</p>
          <p>Prices are in cents.</p>
        </div>
      </article>

      <article style={{ gridArea: "i" }}>
        <h3>Issues</h3>
        <p>
          What there is to do, each with a number, a status and the agents that work on it. You change them, and so do
          the agents.
        </p>
        <ul>
          <li className="issue">
            <span>I-1</span>
            <b>Find what is slow</b>
            <em className="idle">Done</em>
            <span className="block" data-who="pi" data-state="rest">
              <svg aria-hidden="true">
                <use href="#pi" />
              </svg>
            </span>
          </li>
          <li className="issue">
            <span>I-2</span>
            <b>One stock request</b>
            <em className="idle">In review</em>
            <span className="block" data-who="grok" data-state="on">
              <svg aria-hidden="true">
                <use href="#grok" />
              </svg>
            </span>
          </li>
          <li className="issue">
            <span>I-3</span>
            <b>Show the page first</b>
            <em className="idle">In progress</em>
            <span className="block" data-who="opencode" data-state="on">
              <svg aria-hidden="true">
                <use href="#opencode" />
              </svg>
            </span>
          </li>
          <li className="issue">
            <span>I-4</span>
            <b>Fewer fonts</b>
            <em className="idle">Todo</em>
            <span className="block" />
          </li>
        </ul>
      </article>

      <article style={{ gridArea: "o" }}>
        <h3>
          Handing over
          <span className="bits">
            <span className="block" data-who="claude" data-state="rest">
              <svg aria-hidden="true">
                <use href="#claude" />
              </svg>
            </span>
            <span className="block" data-who="grok" data-state="on">
              <svg aria-hidden="true">
                <use href="#grok" />
              </svg>
            </span>
          </span>
        </h3>
        <p>
          Move a running task to a different coding agent. It keeps its messages, its issue and its folder. In a
          command, the coding agent is called the harness.
        </p>
        <p className="code">
          <code>
            {"vibest handoff ses_7f3a "}
            <span>--harness grok</span>
          </code>
        </p>
      </article>

      <article style={{ gridArea: "a" }}>
        <h3>Automations</h3>
        <p>
          A message to an agent, once or on a schedule. A small script can look first, so that an agent runs when there
          is something to do.
        </p>
        <p className="code">
          <code>
            {"vibest automation create Nightly "}
            <span>--cron &apos;0 3 * * *&apos;</span> <span>--send-to ses_7f3a</span>{" "}
            <span>-- &apos;Run the tests&apos;</span>
          </code>
        </p>
      </article>

      <article style={{ gridArea: "t" }}>
        <h3>Tools</h3>
        <p>
          Add an MCP server once for all your agents. An agent can also write a short script that calls several tools at
          once, so the model does not have to take every step.
        </p>
        <p className="code">
          <code>{"tools.logs.search({ page: 'cart' })"}</code>
        </p>
      </article>

      <article style={{ gridArea: "m" }}>
        <h3>Other machines</h3>
        <p>In a Git project, agents can also run on your other machines. Add one over SSH or with an invite code.</p>
        <ul>
          <li className="issue">
            <b>This Mac</b>
            <span className="block" data-who="claude" data-state="on">
              <svg aria-hidden="true">
                <use href="#claude" />
              </svg>
            </span>
            <span className="block" data-who="opencode" data-state="on">
              <svg aria-hidden="true">
                <use href="#opencode" />
              </svg>
            </span>
          </li>
          <li className="issue">
            <b>linux-box</b>
            <span className="block" data-who="pi" data-state="on">
              <svg aria-hidden="true">
                <use href="#pi" />
              </svg>
            </span>
          </li>
        </ul>
      </article>

      <article className="plugins" style={{ gridArea: "p" }}>
        <h3>Plugins</h3>
        <p>
          A file of yours that changes how Vibest works: which coding agent takes a task, which tasks are refused, what
          happens when an agent has finished.
        </p>
        <p className="code">
          <code>{"if (event.prompt.startsWith('ask:'))\n  event.harness = 'pi'"}</code>
        </p>
      </article>
    </div>
  </section>
)
