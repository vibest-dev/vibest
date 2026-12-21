import { useLocalSearchParams } from "expo-router"

import { ProjectScreen } from "../../../src/screens/project.tsx"

export default function ProjectRoute() {
  const { environmentId, projectId } = useLocalSearchParams<{ environmentId: string; projectId: string }>()

  return <ProjectScreen environmentId={environmentId} projectId={projectId} />
}
