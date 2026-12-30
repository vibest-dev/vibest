import type { Project } from "@vibest/schema/project"
import { type Evidence, type EvidenceKind, sameEvidenceKind } from "@vibest/state/evidence"
import { type FileIssue, issueFile, type PanelFile, sameFile } from "@vibest/state/panel-file"
import type { PanelItem } from "@vibest/state/panel-state"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { notify } from "herdr"

import { evidencePullFile, resolveEvidenceFile } from "./evidence-resolve.ts"
import type { LookupEntry } from "./keyed-lookup.ts"
import {
  closeEvidencePanelItem,
  isKeptPanelItem,
  openEvidencePanelItem,
  returnToOverviewPanelItem,
  showsPanelItem,
} from "./panel-tabs.ts"
import { memberWorktreePlace } from "./worktree-place.ts"

export type OpenedChip =
  | { readonly kind: "evidence"; readonly evidence: EvidenceKind }
  | { readonly kind: "issue"; readonly issue: FileIssue }

interface PanelOpened {
  readonly panelKey: string | undefined
  readonly chip: OpenedChip
  readonly item: PanelFile
  readonly owned: boolean
}

interface PendingOpen {
  readonly ownerKey: string
  readonly panelKey: string | undefined
  readonly environmentId: string
  readonly projectId: string
  readonly evidence: Evidence
}

export interface OverviewPanelHost {
  openEvidence(item: PanelItem, panelKey?: string): void
  isKept(item: PanelItem, panelKey?: string): boolean
  shows(item: PanelItem, panelKey?: string): boolean
  closeEvidence(item: PanelItem, panelKey?: string): void
  returnToOverview(item: PanelItem, panelKey?: string): void
  error(title: string): void
}

const defaultHost: OverviewPanelHost = {
  openEvidence: openEvidencePanelItem,
  isKept: isKeptPanelItem,
  shows: showsPanelItem,
  closeEvidence: closeEvidencePanelItem,
  returnToOverview: returnToOverviewPanelItem,
  error: (title) => notify({ title, level: "error" }),
}

const sameChip = (a: OpenedChip, b: OpenedChip): boolean => {
  if (a.kind !== b.kind) return false

  if (a.kind === "issue" && b.kind === "issue") {
    return a.issue.environmentId === b.issue.environmentId && a.issue.issueId === b.issue.issueId
  }

  if (a.kind === "evidence" && b.kind === "evidence") return sameEvidenceKind(a.evidence, b.evidence)

  return false
}

export class OverviewEvidence {
  private readonly opened = new Map<string, PanelOpened>()
  private pending: PendingOpen | null = null

  constructor(private readonly host: OverviewPanelHost = defaultHost) {}

  isEvidenceOpen(ownerKey: string, ev: Evidence): boolean {
    return this.isChipOpen(ownerKey, { kind: "evidence", evidence: ev.kind })
  }

  isIssueOpen(ownerKey: string, issue: FileIssue): boolean {
    return this.isChipOpen(ownerKey, { kind: "issue", issue })
  }

  private isChipOpen(ownerKey: string, chip: OpenedChip): boolean {
    const entry = this.opened.get(ownerKey)

    return entry !== undefined && sameChip(entry.chip, chip) && this.host.shows(entry.item, entry.panelKey)
  }

  private toggleOpenChip(ownerKey: string, chip: OpenedChip): boolean {
    const entry = this.opened.get(ownerKey)

    if (entry === undefined || !sameChip(entry.chip, chip) || !this.host.shows(entry.item, entry.panelKey)) {
      return false
    }

    if (entry.owned && !this.host.isKept(entry.item, entry.panelKey)) {
      this.host.closeEvidence(entry.item, entry.panelKey)
    } else {
      this.host.returnToOverview(entry.item, entry.panelKey)
    }

    this.opened.delete(ownerKey)

    return true
  }

  openItem(ownerKey: string, panelKey: string | undefined, chip: OpenedChip, item: PanelFile): void {
    const existing = this.opened.get(ownerKey)
    const wasOwned = existing !== undefined && existing.owned && sameFile(existing.item, item)
    const owned = wasOwned || !this.host.isKept(item, panelKey)

    if (
      !owned &&
      existing !== undefined &&
      existing.owned &&
      !sameFile(existing.item, item) &&
      !this.host.isKept(existing.item, existing.panelKey)
    ) {
      this.host.closeEvidence(existing.item, existing.panelKey)
    }

    this.host.openEvidence(item, panelKey)
    this.opened.set(ownerKey, { panelKey, chip, item, owned })
  }

  toggleIssue(ownerKey: string, panelKey: string | undefined, issue: FileIssue): void {
    const chip: OpenedChip = { kind: "issue", issue }

    if (this.toggleOpenChip(ownerKey, chip)) return

    this.openItem(ownerKey, panelKey, chip, issueFile(issue.environmentId, issue))
  }

  toggleEvidence(
    ownerKey: string,
    panelKey: string | undefined,
    state: VibestState,
    group: ProjectGroup | null,
    environmentId: string,
    projectId: string,
    ev: Evidence,
    readFolder: (retry: boolean) => LookupEntry<Project.Folder>,
    openUrl: (url: string) => void,
  ): void {
    const chip: OpenedChip = { kind: "evidence", evidence: ev.kind }

    if (this.toggleOpenChip(ownerKey, chip)) return

    if (group === null) {
      this.host.error(`Couldn't open ${ev.label}: project is not available.`)

      return
    }

    if (ev.kind.kind === "pull") {
      const place = memberWorktreePlace(group, environmentId, projectId)

      if (!place || place.github.length === 0) {
        openUrl(ev.kind.url)

        return
      }

      this.openItem(ownerKey, panelKey, chip, evidencePullFile(ev.kind, environmentId, projectId, place.on))

      return
    }

    const resolved = resolveEvidenceFile(state, group, environmentId, projectId, ev.kind.path, ev.kind.artifact, () =>
      readFolder(true),
    )

    if (resolved.kind === "ready") {
      this.pending = null
      this.openItem(ownerKey, panelKey, chip, resolved.file)

      return
    }

    if (resolved.kind === "loading") {
      this.pending = { ownerKey, panelKey, environmentId, projectId, evidence: ev }

      return
    }

    this.host.error(`Couldn't open ${ev.kind.path}: ${resolved.why}`)
  }

  resolvePending(
    openKey: string | null,
    state: VibestState,
    group: ProjectGroup | null,
    readFolder: (environmentId: string, projectId: string) => LookupEntry<Project.Folder>,
  ): void {
    const pending = this.pending

    if (pending === null) return

    if (openKey !== pending.ownerKey || group === null) {
      this.pending = null

      return
    }

    const { evidence, environmentId, projectId, panelKey, ownerKey } = pending

    if (evidence.kind.kind === "pull") {
      this.pending = null

      return
    }

    const resolved = resolveEvidenceFile(
      state,
      group,
      environmentId,
      projectId,
      evidence.kind.path,
      evidence.kind.artifact,
      () => readFolder(environmentId, projectId),
    )

    if (resolved.kind === "loading") return

    this.pending = null

    if (resolved.kind === "ready") {
      this.openItem(ownerKey, panelKey, { kind: "evidence", evidence: evidence.kind }, resolved.file)
    } else {
      this.host.error(`Couldn't open ${evidence.kind.path}: ${resolved.why}`)
    }
  }

  closeOwner(ownerKey: string): void {
    if (this.pending?.ownerKey === ownerKey) this.pending = null

    const entry = this.opened.get(ownerKey)

    if (entry === undefined) return

    this.opened.delete(ownerKey)

    if (entry.owned && !this.host.isKept(entry.item, entry.panelKey)) {
      this.host.closeEvidence(entry.item, entry.panelKey)
    }
  }
}
