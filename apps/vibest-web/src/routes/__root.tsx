import { createRootRoute } from "@tanstack/react-router"

import { NotFound } from "../views/common.tsx"
import { Shell } from "../views/shell.tsx"

export const Route = createRootRoute({ component: Shell, notFoundComponent: () => <NotFound /> })
