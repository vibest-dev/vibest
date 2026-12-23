import { Link } from "@tanstack/react-router"

export const Nav = () => (
  <header className="nav">
    <Link to="/" className="nav-title">
      <svg width="18" height="15" viewBox="0 0 6 5" fill="currentColor" aria-hidden="true">
        <path d="M0 0h2v2h2V0h2v2H5v2H4v1H2V4H1V2H0z" />
      </svg>
      vibest
    </Link>
    <nav aria-label="Main">
      <a href="/getting-started">Docs</a>
      <a href="https://github.com/vibest-dev/vibest" aria-label="GitHub">
        GitHub
      </a>
    </nav>
  </header>
)
