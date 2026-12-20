import { createFileRoute } from "@tanstack/react-router"

import { AttentionView } from "../views/attention.tsx"

export const Route = createFileRoute("/attention")({ component: AttentionView })
