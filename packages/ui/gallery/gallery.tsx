import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Card,
  CardHeader,
  CardPanel,
  CardTitle,
  Checkbox,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Composer,
  type Delivery,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Field,
  FieldLabel,
  FileTile,
  HarnessTile,
  Icon,
  Inline,
  Input,
  Kbd,
  MarkdownView,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  Message,
  MainScroll,
  Page,
  PageHeader,
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
  ProjectTile,
  Quote,
  ScrollArea,
  SectionLabel,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Separator,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  Spinner,
  Split,
  Stack,
  StatusDot,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Text,
  Textarea,
  ThemeToggle,
  ThingTile,
  ToastProvider,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
  TypingIndicator,
  toastManager,
} from "@vibest/ui"
import * as React from "react"

const statuses = [
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In progress" },
  { value: "in_review", label: "In review" },
  { value: "done", label: "Done" },
]

const sample = `## Spec: vibest web UI

The page answers **what needs me**, what is ready to look at and what is still working.

- Attention stays its own list
- Status shows beside it

\`\`\`ts
const waiting = attention.filter((item) => item.open)
\`\`\`

> Threads are page state only.

| View | Reads |
| --- | --- |
| Home | \`attention.list\` |
`

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card id={title}>
    <CardHeader>
      <CardTitle>{title}</CardTitle>
    </CardHeader>
    <CardPanel>
      <Stack>{children}</Stack>
    </CardPanel>
  </Card>
)

const sections = [
  "Button",
  "Badge",
  "Form controls",
  "Toggles",
  "Alert",
  "Overlays",
  "Navigation",
  "Table",
  "Text and status",
  "Conversation",
  "Markdown",
  "Empty",
]

const ComposerDemo = () => {
  const [text, setText] = React.useState("")
  const [delivery, setDelivery] = React.useState<Delivery>("queue")

  return (
    <Composer
      delivery={delivery}
      onDeliveryChange={setDelivery}
      onSend={() => {
        toastManager.add({ title: "Sent", description: text, type: "success" })
        setText("")
      }}
      onValueChange={setText}
      placeholder="Message Coordinator…"
      value={text}
    />
  )
}

export function Gallery(): React.ReactElement {
  return (
    <ToastProvider>
      <TooltipProvider>
        <SidebarProvider>
          <Sidebar variant="inset">
            <SidebarHeader>
              <Text weight="semibold">@vibest/ui</Text>
            </SidebarHeader>
            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupLabel>Components</SidebarGroupLabel>
                <SidebarMenu>
                  {sections.map((name) => (
                    <SidebarMenuItem key={name}>
                      <SidebarMenuButton render={<a href={`#${name}`} />}>{name}</SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            </SidebarContent>
          </Sidebar>
          <SidebarInset>
            <MainScroll>
              <Page>
                <PageHeader
                  actions={
                    <>
                      <Badge variant="outline">private</Badge>
                      <ThemeToggle />
                      <SidebarTrigger />
                    </>
                  }
                  description="coss ui as the shadcn CLI wrote it, plus the vibest additions."
                  title="Components"
                />
                <Section title="Button">
                  <Inline wrap>
                    {(
                      [
                        "default",
                        "secondary",
                        "outline",
                        "ghost",
                        "destructive",
                        "destructive-outline",
                        "link",
                      ] as const
                    ).map((variant) => (
                      <Button key={variant} variant={variant}>
                        {variant}
                      </Button>
                    ))}
                  </Inline>
                  <Inline wrap>
                    <Button size="sm">Small</Button>
                    <Button size="xs" variant="outline">
                      Extra small
                    </Button>
                    <Button aria-label="Copy" size="icon" variant="outline">
                      <Icon name="files" />
                    </Button>
                    <Button aria-label="Close" size="icon-sm" variant="ghost">
                      <Icon name="x" />
                    </Button>
                    <Button loading>Loading</Button>
                    <Button disabled>Disabled</Button>
                  </Inline>
                </Section>
                <Section title="Badge">
                  <Inline wrap>
                    {(["default", "secondary", "outline", "info", "success", "warning", "error"] as const).map(
                      (variant) => (
                        <Badge key={variant} variant={variant}>
                          {variant}
                        </Badge>
                      ),
                    )}
                  </Inline>
                </Section>
                <Section title="Form controls">
                  <Field>
                    <FieldLabel>Reply</FieldLabel>
                    <Input placeholder="Write a reply…" />
                  </Field>
                  <Field>
                    <FieldLabel>Comment</FieldLabel>
                    <Textarea placeholder="Add a comment…" />
                  </Field>
                  <Field>
                    <FieldLabel>Status</FieldLabel>
                    <Select defaultValue="in_review" items={statuses}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {statuses.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </Field>
                  <Inline gap="md" wrap>
                    <Inline>
                      <Checkbox defaultChecked />
                      <Text>Viewed</Text>
                    </Inline>
                    <Inline>
                      <Switch defaultChecked />
                      <Text>Blocking</Text>
                    </Inline>
                  </Inline>
                </Section>
                <Section title="Toggles">
                  <ToggleGroup defaultValue={["markup"]}>
                    <ToggleGroupItem value="markup">Markup</ToggleGroupItem>
                    <ToggleGroupItem value="comment">Comment</ToggleGroupItem>
                    <ToggleGroupItem value="redline">Redline</ToggleGroupItem>
                    <ToggleGroupItem value="label">Label</ToggleGroupItem>
                  </ToggleGroup>
                  <Toolbar>
                    <ToolbarGroup>
                      <ToolbarButton render={<Button size="sm" variant="ghost" />}>
                        <Icon name="files" />
                        Copy
                      </ToolbarButton>
                      <ToolbarButton render={<Button size="sm" variant="ghost" />}>
                        <Icon name="trash" />
                        Delete
                      </ToolbarButton>
                    </ToolbarGroup>
                    <ToolbarSeparator />
                    <ToolbarButton render={<Button size="sm" variant="ghost" />}>
                      <Icon name="message-square" />
                      Comment
                    </ToolbarButton>
                  </Toolbar>
                </Section>
                <Section title="Alert">
                  <Alert variant="warning">
                    <Icon name="warning" />
                    <AlertTitle>Approve the web UI spec?</AlertTitle>
                    <AlertDescription>From Coordinator · I-480</AlertDescription>
                  </Alert>
                  <Alert variant="info">
                    <AlertTitle>racknerd needs login</AlertTitle>
                  </Alert>
                </Section>
                <Section title="Overlays">
                  <Inline wrap>
                    <Dialog>
                      <DialogTrigger render={<Button variant="outline" />}>Global comment</DialogTrigger>
                      <DialogPopup>
                        <DialogHeader>
                          <DialogTitle>Global comment</DialogTitle>
                          <DialogDescription>Sent first, before the line comments.</DialogDescription>
                        </DialogHeader>
                        <DialogPanel>
                          <Textarea placeholder="Add a comment…" />
                        </DialogPanel>
                        <DialogFooter>
                          <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
                          <DialogClose render={<Button />}>Save</DialogClose>
                        </DialogFooter>
                      </DialogPopup>
                    </Dialog>
                    <AlertDialog>
                      <AlertDialogTrigger render={<Button variant="destructive-outline" />}>
                        Discard drafts
                      </AlertDialogTrigger>
                      <AlertDialogPopup>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Discard 3 drafts?</AlertDialogTitle>
                          <AlertDialogDescription>They were found on this file from 12 min ago.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
                          <AlertDialogClose render={<Button variant="destructive" />}>Discard</AlertDialogClose>
                        </AlertDialogFooter>
                      </AlertDialogPopup>
                    </AlertDialog>
                    <Popover>
                      <PopoverTrigger render={<Button variant="outline" />}>Popover</PopoverTrigger>
                      <PopoverPopup>
                        <PopoverTitle>Retry logic</PopoverTitle>
                        <PopoverDescription>Add a comment on the selection.</PopoverDescription>
                      </PopoverPopup>
                    </Popover>
                    <Menu>
                      <MenuTrigger render={<Button aria-label="More" size="icon" variant="outline" />}>
                        <Icon name="ellipsis" />
                      </MenuTrigger>
                      <MenuPopup>
                        <MenuItem>Open in herdr-app</MenuItem>
                        <MenuItem>Copy link</MenuItem>
                        <MenuSeparator />
                        <MenuItem variant="destructive">Dismiss</MenuItem>
                      </MenuPopup>
                    </Menu>
                    <Tooltip>
                      <TooltipTrigger render={<Button variant="ghost" />}>Tooltip</TooltipTrigger>
                      <TooltipPopup>This comment no longer matches a location in the document</TooltipPopup>
                    </Tooltip>
                    <Button
                      onClick={() =>
                        toastManager.add({ title: "Reply sent", description: "To Coordinator", type: "success" })
                      }
                      variant="outline"
                    >
                      Toast
                    </Button>
                  </Inline>
                  <Collapsible>
                    <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>Finished (12)</CollapsibleTrigger>
                    <CollapsiblePanel>
                      <Text tone="muted">Spec writer · claude · idle</Text>
                    </CollapsiblePanel>
                  </Collapsible>
                </Section>
                <Section title="Navigation">
                  <Breadcrumb>
                    <BreadcrumbList>
                      <BreadcrumbItem>
                        <BreadcrumbLink href="#Navigation">vibest</BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                      <BreadcrumbItem>
                        <BreadcrumbLink href="#Navigation">Agents</BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                      <BreadcrumbItem>
                        <BreadcrumbPage>Spec writer</BreadcrumbPage>
                      </BreadcrumbItem>
                    </BreadcrumbList>
                  </Breadcrumb>
                  <Tabs defaultValue="overview">
                    <TabsList>
                      <TabsTab value="overview">Overview</TabsTab>
                      <TabsTab value="agents">Agents</TabsTab>
                      <TabsTab value="issues">Issues</TabsTab>
                      <TabsTab value="library">Library</TabsTab>
                      <TabsTab value="notes">Notes</TabsTab>
                    </TabsList>
                    <TabsPanel value="overview">
                      <Text tone="muted">2 waiting for you · 1 to review · 3 working</Text>
                    </TabsPanel>
                  </Tabs>
                </Section>
                <Section title="Table">
                  <ScrollArea>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Size</TableHead>
                          <TableHead>Modified</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell>web-ui-spec.md</TableCell>
                          <TableCell>14 KB</TableCell>
                          <TableCell>09:50</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>artifact-review-spec.md</TableCell>
                          <TableCell>12 KB</TableCell>
                          <TableCell>09:34</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </Section>
                <Section title="Text and status">
                  <SectionLabel tone="warning">Waiting for you</SectionLabel>
                  <SectionLabel tone="info">Ready to review</SectionLabel>
                  <SectionLabel tone="success">Working</SectionLabel>
                  <Inline wrap>
                    <StatusDot tone="success" />
                    <StatusDot tone="warning" />
                    <StatusDot tone="info" />
                    <StatusDot tone="destructive" />
                    <StatusDot tone="muted" />
                    <Spinner />
                    <Kbd>⌘↵</Kbd>
                    <Avatar>
                      <AvatarFallback>PI</AvatarFallback>
                    </Avatar>
                    <HarnessTile harness="claude" size={20} />
                    <HarnessTile harness="pi" size={20} />
                    <FileTile path="src/app.ts" size={20} />
                    <ThingTile id="issue" size={20} />
                    <ProjectTile mark={{ color: "#22a99a", text: "VB" }} size={20} />
                  </Inline>
                  <Stack gap="xs">
                    <Text size="lg" weight="semibold">
                      Spec writer
                    </Text>
                    <Text tone="muted">claude · fix/web-ui · 2 min ago</Text>
                    <Text mono size="xs" tone="muted">
                      artifacts/web-ui-spec.md
                    </Text>
                  </Stack>
                  <Quote>The page answers what needs me, what is ready to look at and what is still working.</Quote>
                  <Separator />
                  <Split
                    aside={<Text tone="muted">Annotations (2)</Text>}
                    main={<Text>Split keeps a main column and a sticky side column.</Text>}
                  />
                </Section>
                <Section title="Conversation">
                  <Stack gap="sm">
                    <Message from="me" meta="You · 09:26">
                      Write the spec described in the attached brief.
                    </Message>
                    <Message from="agent" meta="Spec writer · 09:32">
                      Spec written: artifacts/web-ui-spec.md
                    </Message>
                    <TypingIndicator label="Spec writer is working" />
                  </Stack>
                  <ComposerDemo />
                </Section>
                <Section title="Markdown">
                  <MarkdownView source={sample} />
                </Section>
                <Section title="Empty">
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Icon name="attention" />
                      </EmptyMedia>
                      <EmptyTitle>No annotations yet</EmptyTitle>
                      <EmptyDescription>Select text to annotate.</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </Section>
              </Page>
            </MainScroll>
          </SidebarInset>
        </SidebarProvider>
      </TooltipProvider>
    </ToastProvider>
  )
}
