import { Link } from "@tanstack/react-router"

import { Footer } from "./footer"

export const NotFound = () => (
  <>
    <main className="missing">
      <h1>404</h1>
      <p>Page not found.</p>
      <Link to="/">Take me home</Link>
    </main>
    <Footer className="on-black" />
  </>
)
