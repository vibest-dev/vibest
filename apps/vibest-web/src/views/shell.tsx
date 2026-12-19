import { Link, Outlet, useMatches } from "@tanstack/react-router"
import { otherEnvironments, type ProjectGroup } from "@vibest/state/project-groups"
import { projectMark } from "@vibest/state/project-mark"
import { projectStatus } from "@vibest/state/project-status"
import { STATUS_LABEL, type VibestEnvironment } from "@vibest/state/vibest-model"
import {
  ColorDot,
  Glyph,
  Inline,
  ListRow,
  Logo,
  MainScroll,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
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
import { InboxIcon, MonitorIcon, PlusIcon, TimerIcon } from "lucide-react"

import { useLive } from "../app.tsx"
import { StatusWord } from "./common.tsx"
import { projectLink, useGroups, useOpenAttention } from "./project-data.ts"
import { ProjectTabs } from "./project.tsx"

function ProjectItem({ group, current }: { group: ProjectGroup; current: string | undefined }) {
  const first = group.members[0]!
  const active = group.members.some((m) => m.project.project.projectId === current)
  const status = projectStatus(group.sessions, 0)
  const elsewhere = otherEnvironments(group)
  const { setOpenMobile } = useSidebar()

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        onClick={() => setOpenMobile(false)}
        render={<Link to="/p/$project" {...projectLink(first)} />}
      >
        <ColorDot color={projectMark(group.label).color} />
        <span>{group.label}</span>
      </SidebarMenuButton>
      {elsewhere.length > 0 || STATUS_LABEL[status] !== null ? (
        <SidebarMenuBadge>
          <Inline gap="xs">
            {elsewhere.length > 0 ? (
              <Glyph icon={MonitorIcon} label={`Also on ${elsewhere.map((m) => m.label).join(", ")}`} />
            ) : null}
            {STATUS_LABEL[status] === null ? null : <StatusWord status={status} />}
          </Inline>
        </SidebarMenuBadge>
      ) : null}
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

function AddProject() {
  return (
    <Popover>
      <PopoverTrigger render={<SidebarGroupAction aria-label="Add project" title="Add project" />}>
        <PlusIcon />
      </PopoverTrigger>
      <PopoverPopup>
        <Text>
          Add a project from a terminal: <Text mono>vibest project add &lt;folder&gt;</Text>
        </Text>
      </PopoverPopup>
    </Popover>
  )
}

function GlobalEntries({ routeId }: { routeId: string | undefined }) {
  const { open } = useOpenAttention()
  const { setOpenMobile } = useSidebar()

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={routeId === "/automation"}
          onClick={() => setOpenMobile(false)}
          render={<Link to="/automation" />}
          tooltip="Automation"
        >
          <TimerIcon />
          <span>Automation</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={routeId === "/attention"}
          onClick={() => setOpenMobile(false)}
          render={<Link to="/attention" />}
          tooltip="Attention"
        >
          <InboxIcon />
          <span>Attention</span>
        </SidebarMenuButton>
        {open.length > 0 ? <SidebarMenuBadge>{open.length}</SidebarMenuBadge> : null}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function Handle() {
  const { setOpenMobile } = useSidebar()

  return (
    <Inline gap="xs">
      <Logo name="vibest" onClick={() => setOpenMobile(false)} render={<Link to="/" />} />
      <SidebarTrigger />
    </Inline>
  )
}

function TopBarHandle() {
  const { isMobile, state } = useSidebar()

  if (isMobile) return <SidebarTrigger />

  return state === "collapsed" ? <Handle /> : null
}

const PAGE_TITLE = new Map([
  ["/attention", "Attention"],
  ["/automation", "Automation"],
])

export function Shell() {
  const groups = useGroups()
  const note = useLive((s) => s.note)
  const leaf = useMatches().at(-1)
  const params: { project?: string } = leaf?.params ?? {}
  const search: { env?: string } = leaf?.search ?? {}
  const current = params.project

  return (
    <ToastProvider>
      <SidebarProvider>
        <Sidebar variant="inset">
          <SidebarHeader>
            <Handle />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <GlobalEntries routeId={leaf?.routeId} />
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>Projects</SidebarGroupLabel>
              <AddProject />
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
            <TopBarHandle />
            {PAGE_TITLE.has(leaf?.routeId ?? "") ? (
              <Text weight="medium">{PAGE_TITLE.get(leaf?.routeId ?? "")}</Text>
            ) : null}
            {current === undefined ? null : (
              <ProjectTabs projectId={current} {...(search.env !== undefined && { environmentId: search.env })} />
            )}
            {note ? <Text tone="muted">{note}</Text> : null}
          </TopBar>
          <MainScroll>
            <Outlet />
          </MainScroll>
        </SidebarInset>
      </SidebarProvider>
    </ToastProvider>
  )
}
