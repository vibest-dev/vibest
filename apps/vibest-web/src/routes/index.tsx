import { createFileRoute } from "@tanstack/react-router"

import { HomeView } from "../views/home.tsx"

export const Route = createFileRoute("/")({ component: HomeView })
