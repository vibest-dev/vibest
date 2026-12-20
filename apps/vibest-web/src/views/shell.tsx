import { Link, Outlet, useMatches } from "@tanstack/react-router"
import { projectMark } from "@vibest/state/project-mark"
import { projectStatus } from "@vibest/state/project-status"
import { STATUS_LABEL } from "@vibest/state/vibest-model"
import {
  ColorDot,
  Glyph,
  Inline,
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
  TabBar,
  TabBarItem,
  TopBar,
  useMediaQuery,
  useSidebar,
} from "@vibest/ui"
import { FolderIcon, InboxIcon, MonitorIcon, PlusIcon, TimerIcon } from "lucide-react"

import { useLive } from "../app.tsx"
import { StatusWord } from "./common.tsx"
import {
  HERE,
  type MachineSection,
  type ProjectPlace,
  projectLink,
  useMachineSections,
  useOpenAttention,
} from "./project-data.ts"
import { ProjectTabs } from "./project.tsx"

function ProjectItem({ place, current }: { place: ProjectPlace; current: Current }) {
  const { group, member } = place
  const { setOpenMobile } = useSidebar()
  const projectId = member.project.project.projectId
  const viewedEnv = member.label === null ? null : member.environmentId

  const active = current.project === projectId && (current.env ?? null) === viewedEnv

  const status = projectStatus(
    group.sessions.filter((s) => s.session.environmentId === member.environmentId),
    0,
  )

  const elsewhere = group.members.filter((m) => m !== member).map((m) => m.label ?? HERE)

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        onClick={() => setOpenMobile(false)}
        render={<Link to="/p/$project" {...projectLink(member)} />}
      >
        <ColorDot color={projectMark(group.label).color} />
        <span>{group.label}</span>
      </SidebarMenuButton>
      {elsewhere.length > 0 || STATUS_LABEL[status] !== null ? (
        <SidebarMenuBadge>
          <Inline gap="xs">
            {elsewhere.length > 0 ? <Glyph icon={MonitorIcon} label={`Also on ${elsewhere.join(", ")}`} /> : null}
            {STATUS_LABEL[status] === null ? null : <StatusWord status={status} />}
          </Inline>
        </SidebarMenuBadge>
      ) : null}
    </SidebarMenuItem>
  )
}

interface Current {
  readonly project: string | undefined
  readonly env: string | undefined
}

function MachineProjects({ section, current }: { section: MachineSection; current: Current }) {
  return (
    <SidebarMenu>
      {section.places.map((place) => (
        <ProjectItem current={current} key={place.group.key} place={place} />
      ))}
    </SidebarMenu>
  )
}

function Projects({ current }: { current: Current }) {
  const sections = useMachineSections()

  if (sections.length === 1)
    return (
      <SidebarGroup>
        <SidebarGroupLabel>Projects</SidebarGroupLabel>
        <AddProject />
        <MachineProjects current={current} section={sections[0]!} />
      </SidebarGroup>
    )

  return sections.map((section) => (
    <SidebarGroup key={section.environmentId}>
      <SidebarGroupLabel>
        <Inline gap="sm">
          <StatusDot tone={section.state === null ? "success" : "warning"} />
          <span>{section.name}</span>
          {section.state === null ? null : (
            <Text size="xs" tone="muted">
              {section.state}
            </Text>
          )}
        </Inline>
      </SidebarGroupLabel>
      {section.local ? <AddProject /> : null}
      <MachineProjects current={current} section={section} />
    </SidebarGroup>
  ))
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
          isActive={routeId?.startsWith("/automation/") === true}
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

function AppTabs({ routeId }: { routeId: string | undefined }) {
  const { open } = useOpenAttention()
  const id = routeId ?? ""

  return (
    <TabBar>
      <TabBarItem
        active={id === "/" || id.startsWith("/p/")}
        icon={<FolderIcon />}
        label="Projects"
        render={<Link to="/" />}
      />
      <TabBarItem
        active={id === "/attention"}
        badge={open.length}
        icon={<InboxIcon />}
        label="Attention"
        render={<Link to="/attention" />}
      />
      <TabBarItem
        active={id.startsWith("/automation/")}
        icon={<TimerIcon />}
        label="Automation"
        render={<Link to="/automation" />}
      />
    </TabBar>
  )
}

const PAGE_TITLE = new Map([
  ["/attention", "Attention"],
  ["/automation/", "Automation"],
  ["/automation/$automationId", "Automation"],
])

export function Shell() {
  const note = useLive((s) => s.note)
  const leaf = useMatches().at(-1)
  const params: { project?: string } = leaf?.params ?? {}
  const search: { env?: string } = leaf?.search ?? {}
  const current = params.project
  const phone = useMediaQuery("max-md")
  const installed = useMediaQuery("(display-mode: standalone)")
  const tabs = phone && installed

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
            <Projects current={{ project: current, env: search.env }} />
          </SidebarContent>
          <SidebarFooter>
            <ThemeToggle />
          </SidebarFooter>
        </Sidebar>
        <SidebarInset data-tab-bar={tabs ? "" : undefined}>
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
          {tabs ? <AppTabs routeId={leaf?.routeId} /> : null}
        </SidebarInset>
      </SidebarProvider>
    </ToastProvider>
  )
}
