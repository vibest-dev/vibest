import module from "node:module"

import { describe, expect, it } from "vitest"

import { readPushPublicKey } from "../src/push-key.ts"

const require = module.createRequire(import.meta.url)

interface EntitlementsPlist {
  readonly "aps-environment"?: string
  readonly "keychain-access-groups"?: readonly string[]
}

interface PluginModule {
  readonly applyEntitlements: (entitlements: EntitlementsPlist, bundleId: string) => EntitlementsPlist
  readonly applyXcodeTarget: (
    project: FakeProject,
    options: { readonly bundleId: string; readonly version: string; readonly buildNumber: string },
  ) => FakeProject
}

interface BuildConfig {
  name: string
  buildSettings: Record<string, string>
}

interface FakeProject {
  readonly groups: Array<{ files: readonly string[]; name: string; path: string }>
  readonly attachedGroups: string[]
  readonly targets: Map<
    string,
    {
      uuid: string
      pbxNativeTarget: { buildConfigurationList: string; productReference: string }
    }
  >
  readonly phases: Array<{ files: readonly string[]; type: string; comment: string; target: string }>
  readonly attributes: Array<{ prop: string; value: string; target: string }>
  readonly configs: Record<string, BuildConfig>
  readonly configLists: Record<string, { buildConfigurations: Array<{ value: string }> }>
  readonly fileRefs: Record<string, { path?: string; lastKnownFileType?: string }>
  readonly buildFiles: Record<string, { fileRef?: string; settings?: { ATTRIBUTES: string[] } }>
  pbxTargetByName: (name: string) => { buildConfigurationList: string; productReference: string } | null
  addPbxGroup: (files: readonly string[], name: string, path: string) => { uuid: string }
  getFirstProject: () => { firstProject: { mainGroup: string } }
  addToPbxGroup: (uuid: string, parent: string) => void
  addTarget: (
    name: string,
    type: string,
    subfolder: string,
    bundleId: string,
  ) => { uuid: string; pbxNativeTarget: { buildConfigurationList: string; productReference: string } }
  addBuildPhase: (files: readonly string[], type: string, comment: string, target: string) => void
  addTargetAttribute: (prop: string, value: string, target: { uuid: string }) => void
  pbxFileReferenceSection: () => Record<string, { path?: string; lastKnownFileType?: string }>
  pbxBuildFileSection: () => Record<string, { fileRef?: string; settings?: { ATTRIBUTES: string[] } }>
  pbxXCConfigurationList: () => Record<string, { buildConfigurations: Array<{ value: string }> }>
  pbxXCBuildConfigurationSection: () => Record<string, BuildConfig>
}

const makeFakeProject = (): FakeProject => {
  const project: FakeProject = {
    groups: [],
    attachedGroups: [],
    targets: new Map(),
    phases: [],
    attributes: [],
    configs: {
      cfg_debug: { name: "Debug", buildSettings: {} },
      cfg_release: { name: "Release", buildSettings: {} },
    },
    configLists: {
      list_1: { buildConfigurations: [{ value: "cfg_debug" }, { value: "cfg_release" }] },
    },
    fileRefs: {
      ref_ent: { path: '"NotificationService.entitlements"', lastKnownFileType: "unknown" },
    },
    buildFiles: {
      bf_appex: { fileRef: "ref_appex" },
    },
    pbxTargetByName: (name) => project.targets.get(name)?.pbxNativeTarget ?? null,
    addPbxGroup: (files, name, path) => {
      project.groups.push({ files, name, path })

      return { uuid: "group_1" }
    },
    getFirstProject: () => ({ firstProject: { mainGroup: "main_group" } }),
    addToPbxGroup: (uuid) => {
      project.attachedGroups.push(uuid)
    },
    addTarget: (name) => {
      const created = {
        uuid: "target_1",
        pbxNativeTarget: { buildConfigurationList: "list_1", productReference: "ref_appex" },
      }

      project.targets.set(name, created)

      return created
    },
    addBuildPhase: (files, type, comment, target) => {
      project.phases.push({ files, type, comment, target })
    },
    addTargetAttribute: (prop, value, target) => {
      project.attributes.push({ prop, value, target: target.uuid })
    },
    pbxFileReferenceSection: () => project.fileRefs,
    pbxBuildFileSection: () => project.buildFiles,
    pbxXCConfigurationList: () => project.configLists,
    pbxXCBuildConfigurationSection: () => project.configs,
  }

  return project
}

const plugin = require("../plugins/notification-service.js") as PluginModule

describe("notification service config plugin and native push key", () => {
  it("reads the X25519 public key from the native VibestPush module", async () => {
    expect(await readPushPublicKey()).toBe("Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=")
  })

  it("keeps the app's own keychain group first and appends the shared push group idempotently", () => {
    const first = plugin.applyEntitlements({ "aps-environment": "development" }, "dev.vibest.mobile")

    expect(first).toEqual({
      "aps-environment": "development",
      "keychain-access-groups": [
        "$(AppIdentifierPrefix)dev.vibest.mobile",
        "$(AppIdentifierPrefix)dev.vibest.mobile.push",
      ],
    })

    const second = plugin.applyEntitlements(first, "dev.vibest.mobile")

    expect(second).toEqual(first)
  })

  it("adds the NotificationService extension target with matching versions and updates idempotently", () => {
    const project = makeFakeProject()

    plugin.applyXcodeTarget(project, { bundleId: "dev.vibest.mobile", version: "0.0.1", buildNumber: "42" })

    expect(project.groups).toEqual([
      {
        name: "NotificationService",
        path: "NotificationService",
        files: [
          "NotificationService.swift",
          "PushSealing.swift",
          "PushKeychain.swift",
          "Info.plist",
          "NotificationService.entitlements",
        ],
      },
    ])
    expect(project.attachedGroups).toEqual(["group_1"])
    expect(project.phases.map(({ type, files }) => ({ type, files }))).toEqual([
      { type: "PBXSourcesBuildPhase", files: ["NotificationService.swift", "PushSealing.swift", "PushKeychain.swift"] },
      { type: "PBXResourcesBuildPhase", files: [] },
      { type: "PBXFrameworksBuildPhase", files: [] },
    ])
    expect(project.fileRefs.ref_ent?.lastKnownFileType).toBe("text.plist.entitlements")
    expect(project.buildFiles.bf_appex?.settings).toEqual({ ATTRIBUTES: ["RemoveHeadersOnCopy"] })
    expect(project.configs.cfg_release?.buildSettings).toMatchObject({
      APPLICATION_EXTENSION_API_ONLY: "YES",
      CODE_SIGN_ENTITLEMENTS: '"NotificationService/NotificationService.entitlements"',
      CURRENT_PROJECT_VERSION: '"42"',
      INFOPLIST_FILE: '"NotificationService/Info.plist"',
      IPHONEOS_DEPLOYMENT_TARGET: "17.5",
      MARKETING_VERSION: '"0.0.1"',
      PRODUCT_BUNDLE_IDENTIFIER: '"dev.vibest.mobile.notifications"',
      SKIP_INSTALL: "YES",
      SWIFT_COMPILATION_MODE: "wholemodule",
      SWIFT_VERSION: "5.0",
    })

    plugin.applyXcodeTarget(project, { bundleId: "dev.vibest.mobile", version: "0.0.2", buildNumber: "43" })

    expect(project.groups).toHaveLength(1)
    expect(project.phases).toHaveLength(3)
    expect(project.configs.cfg_release?.buildSettings.MARKETING_VERSION).toBe('"0.0.2"')
    expect(project.configs.cfg_release?.buildSettings.CURRENT_PROJECT_VERSION).toBe('"43"')
  })
})
