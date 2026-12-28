import { Link } from "@tanstack/react-router"

export const Nav = () => (
  <header className="nav">
    <Link to="/" className="nav-title">
      <svg width="22" height="18" viewBox="0 0 6 5" fill="currentColor" aria-hidden="true">
        <path d="M0 0h2v2h2V0h2v2H5v2H4v1H2V4H1V2H0z" />
      </svg>
      Vibest
    </Link>
    <a href="/getting-started">Docs</a>
    <a href="https://github.com/vibest-dev/vibest">GitHub</a>
  </header>
)
