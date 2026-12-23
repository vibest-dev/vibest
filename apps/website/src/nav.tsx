import { Link } from "@tanstack/react-router"

export const Nav = () => (
  <header className="nav">
    <Link to="/" className="nav-title">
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
