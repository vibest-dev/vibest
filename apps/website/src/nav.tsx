import { Link, useMatch } from "@tanstack/react-router"

import { repository } from "./footer"

export const Nav = () => {
  const isDocs = Boolean(useMatch({ from: "/$page", shouldThrow: false }))

  return (
    <header className="top wrap">
      <Link to="/" className="home">
        <svg viewBox="0 0 6 5" aria-hidden="true">
          <path d="M0 0h2v2h2V0h2v2H5v2H4v1H2V4H1V2H0z" />
        </svg>
        Vibest
      </Link>
      <Link
        to="/$page"
        params={{ page: "getting-started" }}
        className="button ghost"
        activeProps={{ "aria-current": "page" }}
        inactiveProps={{ "aria-current": isDocs ? "page" : undefined }}
      >
        Docs
      </Link>
      <a className="button ghost" href={repository}>
        GitHub
      </a>
    </header>
  )
}
