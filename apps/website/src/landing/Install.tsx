import { useState } from "react"

const command = "npm i -g @vibest/cli@beta"

export const Install = () => {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    await navigator.clipboard.writeText(command)
    setCopied(true)
  }

  return (
    <div className="install-block">
      <div className="install">
        <code>
          <span className="prompt">$</span> <span className="command">{command}</span>
        </code>
        <button type="button" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
        <span className="sr-only" aria-live="polite">
          {copied ? "Install command copied" : ""}
        </span>
      </div>
      <p className="install-note">vibest is in beta: interfaces still change.</p>
    </div>
  )
}
