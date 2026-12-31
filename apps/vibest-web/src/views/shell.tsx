import { Link, Outlet, useMatches } from "@tanstack/react-router"
import { useLive } from "@vibest/app-api/context"
import { fullName, otherEnvironments, type ProjectGroup } from "@vibest/state/project-groups"
import { projectMark } from "@vibest/state/project-mark"
import { projectStatus } from "@vibest/state/project-status"
import { limitText } from "@vibest/state/usage"
import { STATUS_LABEL } from "@vibest/state/vibest-model"
import {
  Glyph,
  Icon,
  IconSlot,
  Inline,
  Logo,
  MainScroll,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  ProjectTile,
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
  Stack,
  Text,
  ThemeToggle,
  ToastProvider,
  TabBar,
  TabBarItem,
  TopBar,
  useMediaQuery,
  useSidebar,
} from "@vibest/ui"

import { StatusWord } from "./common.tsx"
import { projectLink, useGroups, useOpenAttention, useUsage } from "./project-data.ts"
import { ProjectTabs } from "./project.tsx"

function ProjectItem({ group, current }: { group: ProjectGroup; current: Current }) {
  const { setOpenMobile } = useSidebar()
  const member = group.members[0]!

  const active = group.members.some((m) => current.project === m.project.project.projectId)
  const status = projectStatus(group.sessions, 0)
  const elsewhere = [...new Set(otherEnvironments(group).map((m) => m.label))]
  const on = group.members.some((m) => m.label === null) ? "Also on" : "On"

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        onClick={() => setOpenMobile(false)}
        render={<Link to="/p/$project" {...projectLink(member)} />}
      >
        <IconSlot>
          <ProjectTile mark={projectMark(group.name)} size={18} />
        </IconSlot>
        <span>{fullName(group)}</span>
      </SidebarMenuButton>
      {elsewhere.length > 0 || STATUS_LABEL[status] !== null ? (
        <SidebarMenuBadge>
          <Inline gap="xs">
            {elsewhere.length > 0 ? <Glyph icon="monitor" label={`${on} ${elsewhere.join(", ")}`} /> : null}
            {STATUS_LABEL[status] === null ? null : <StatusWord status={status} />}
          </Inline>
        </SidebarMenuBadge>
      ) : null}
    </SidebarMenuItem>
  )
}

interface Current {
  readonly project: string | undefined
}

function Projects({ current }: { current: Current }) {
  const groups = useGroups()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <AddProject />
      <SidebarMenu>
        {groups.map((group) => (
          <ProjectItem current={current} group={group} key={group.key} />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function AddProject() {
  return (
    <Popover>
      <PopoverTrigger render={<SidebarGroupAction aria-label="Add project" title="Add project" />}>
        <Icon name="plus" />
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
          <Icon name="automation" />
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
          <Icon name="attention" />
          <span>Attention</span>
        </SidebarMenuButton>
        {open.length > 0 ? <SidebarMenuBadge>{open.length}</SidebarMenuBadge> : null}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function Usage() {
  return useUsage().map(({ environmentId, machine, harness, provider, limits }) => (
    <SidebarGroup key={`${environmentId}:${harness}:${provider}`}>
      <Stack gap="xs">
        <Text size="xs" weight="medium">
          {[harness, provider, machine].filter(Boolean).join(" · ")}
        </Text>
        <Inline gap="sm" wrap>
          {limits.map((limit) => (
            <Text key={limit.window} size="xs" tone={limit.status === "limited" ? "warning" : "muted"}>
              {limitText(limit)}
            </Text>
          ))}
        </Inline>
      </Stack>
    </SidebarGroup>
  ))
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
        icon={<Icon name="folder" />}
        label="Projects"
        render={<Link to="/" />}
      />
      <TabBarItem
        active={id === "/attention"}
        badge={open.length}
        icon={<Icon name="attention" />}
        label="Attention"
        render={<Link to="/attention" />}
      />
      <TabBarItem
        active={id.startsWith("/automation/")}
        icon={<Icon name="automation" />}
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
            <Projects current={{ project: current }} />
          </SidebarContent>
          <SidebarFooter>
            <Usage />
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
