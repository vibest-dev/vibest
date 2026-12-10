export const ProjectFolder = {
  projects: "projects",
  notes: "notes.md",
  preferences: "preferences.md",
  memory: "memory",
  memoryIndex: "MEMORY.md",
  artifacts: "artifacts",
  sessions: "sessions",
  codemode: "codemode",
} as const

export const projectNotesPath = (directory: string): string =>
  `${directory.endsWith("/") ? directory.slice(0, -1) : directory}/${ProjectFolder.notes}`
