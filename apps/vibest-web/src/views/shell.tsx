import { Link, Outlet, useLocation, useMatches } from "@tanstack/react-router"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestEnvironment } from "@vibest/state/vibest-model"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Brand,
  ListRow,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  StatusDot,
  Text,
  ThemeToggle,
  ToastProvider,
  TopBar,
  useSidebar,
} from "@vibest/ui"
import { FolderIcon, HouseIcon } from "lucide-react"
import { Fragment, useEffect } from "react"

import { useLive } from "../app.tsx"
import { projectLink, useGroups, useProjectData } from "./project-data.ts"

function ProjectItem({ group, current }: { group: ProjectGroup; current: string | undefined }) {
  const { focus } = useProjectData(group)
  const first = group.members[0]!
  const active = group.members.some((m) => m.project.project.projectId === current)

  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={active} render={<Link to="/p/$project" {...projectLink(first)} />}>
        <FolderIcon />
        {group.label}
      </SidebarMenuButton>
      {focus.needsYou.length > 0 ? <SidebarMenuBadge>{focus.needsYou.length}</SidebarMenuBadge> : null}
    </SidebarMenuItem>
  )
}

const ENVIRONMENT_STATE: Record<VibestEnvironment["status"], string | null> = {
  connected: null,
  connecting: "connecting",
  needs_login: "needs login",
  needs_upgrade: "other version",
  unreachable: "unreachable",
}

const environmentState = (e: VibestEnvironment): string | null => ENVIRONMENT_STATE[e.status]

function Machines() {
  const environments = useLive((s) => s.environments)

  if (environments.length === 0) return null

  return (
    <>
      <SidebarGroupLabel>Machines</SidebarGroupLabel>
      {environments.map((e) => (
        <ListRow key={e.environmentId}>
          <StatusDot tone={e.status === "connected" ? "success" : "warning"} />
          <Text truncate>{e.name}</Text>
          {environmentState(e) ? <Text tone="muted">{environmentState(e)}</Text> : null}
        </ListRow>
      ))}
    </>
  )
}

function Crumbs() {
  const leaf = useMatches().at(-1)
  const groups = useGroups()
  const params: { project?: string; tab?: string } = leaf?.params ?? {}
  const group = groups.find((g) => g.members.some((m) => m.project.project.projectId === params.project))

  const trail = [
    "Home",
    ...(group ? [group.label] : []),
    ...(params.tab === "agents" ? ["Agents"] : group && leaf?.routeId === "/p/$project/" ? ["Overview"] : []),
  ]

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {trail.map((label, i) => (
          <Fragment key={label}>
            {i > 0 ? <BreadcrumbSeparator /> : null}
            <BreadcrumbItem>
              {i === 0 && trail.length > 1 ? (
                <BreadcrumbLink render={<Link to="/" />}>{label}</BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

function CloseDrawerOnNavigate() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const { setOpenMobile } = useSidebar()

  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile])

  return null
}

export function Shell() {
  const groups = useGroups()
  const note = useLive((s) => s.note)
  const leaf = useMatches().at(-1)
  const params: { project?: string } = leaf?.params ?? {}
  const current = params.project

  return (
    <ToastProvider>
      <SidebarProvider>
        <CloseDrawerOnNavigate />
        <Sidebar variant="inset">
          <SidebarHeader>
            <Brand name="vibest" render={<Link to="/" />} subtitle="Web" />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={leaf?.routeId === "/"} render={<Link to="/" />}>
                    <HouseIcon />
                    Home
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Projects</SidebarGroupLabel>
              <SidebarMenu>
                {groups.map((group) => (
                  <ProjectItem current={current} group={group} key={group.key} />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <Machines />
            <ThemeToggle />
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          <TopBar>
            <SidebarTrigger />
            <Crumbs />
            {note ? <Text tone="muted">{note}</Text> : null}
          </TopBar>
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </ToastProvider>
  )
}
