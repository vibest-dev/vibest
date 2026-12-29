import { Link } from "@tanstack/react-router"

export const NotFound = () => (
  <div className="wrap missing-wrap">
    <main className="pane missing">
      <h1>404</h1>
      <p>Page not found.</p>
      <Link to="/" className="button solid">
        Take me home
      </Link>
    </main>
  </div>
)
