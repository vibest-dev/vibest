import { Link, useMatch } from "@tanstack/react-router"

import { repository } from "./footer"

export const Nav = () => {
  const isDocs = Boolean(useMatch({ from: "/$page", shouldThrow: false }))

  return (
    <header className="top">
      <Link to="/" className="home">
        <svg viewBox="0 0 6 5" aria-hidden="true">
          <path d="M0 0h2v2h2V0h2v2H5v2H4v1H2V4H1V2H0z" />
        </svg>
        Vibest
      </Link>
      <Link to="/$page" params={{ page: "getting-started" }} aria-current={isDocs ? "true" : undefined}>
        Docs
      </Link>
      <a href={repository}>GitHub</a>
    </header>
  )
}
