import { Link } from "@tanstack/react-router"

export const repository = "https://github.com/vibest-dev/vibest"

export const Footer = ({ className }: { readonly className?: string }) => (
  <footer className={className ? `foot ${className}` : "foot"}>
    <span>Vibest is open source under Apache 2.0.</span>
    <Link to="/$page" params={{ page: "getting-started" }}>
      Docs
    </Link>
    <a href={`${repository}/releases`}>Releases</a>
    <a href={repository}>GitHub</a>
  </footer>
)
