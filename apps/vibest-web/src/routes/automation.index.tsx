import { createFileRoute } from "@tanstack/react-router"

import { AutomationView } from "../views/automation.tsx"

export const Route = createFileRoute("/automation/")({ component: AutomationView })
