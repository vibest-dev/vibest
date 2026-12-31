import fs from "node:fs"
import module from "node:module"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { readPushPublicKey } from "../src/push-key.ts"

const require = module.createRequire(import.meta.url)

interface BuildPhaseRef {
  readonly value: string
  readonly comment: string
}

interface NativeTarget {
  readonly name: string
  readonly buildConfigurationList: string
  readonly productReference: string
  readonly buildPhases: readonly BuildPhaseRef[]
  readonly dependencies: readonly BuildPhaseRef[]
}

interface BuildConfig {
  readonly name: string
  readonly buildSettings: Readonly<Record<string, string | number | readonly string[] | undefined>>
}

interface PbxFileRef {
  readonly path?: string
  readonly lastKnownFileType?: string
}

interface PbxBuildFile {
  readonly fileRef?: string
  readonly settings?: { readonly ATTRIBUTES: readonly string[] }
}

interface PbxSourcesPhase {
  readonly files: readonly BuildPhaseRef[]
}

interface XcodeProject {
  readonly writeSync: () => string
  readonly hash: {
    readonly project: {
      readonly objects: {
        readonly PBXSourcesBuildPhase: Readonly<Record<string, PbxSourcesPhase>>
        readonly PBXFileReference: Readonly<Record<string, PbxFileRef>>
        readonly PBXBuildFile: Readonly<Record<string, PbxBuildFile>>
      }
    }
  }
}

interface ConfigPluginsModule {
  readonly IOSConfig: {
    readonly Target: {
      readonly getNativeTargets: (project: XcodeProject) => readonly (readonly [string, NativeTarget])[]
    }
    readonly XcodeUtils: {
      readonly getPbxproj: (projectRoot: string) => XcodeProject
      readonly getBuildConfigurationsForListId: (
        project: XcodeProject,
        configurationListId: string,
      ) => readonly (readonly [string, BuildConfig])[]
      readonly unquote: (value: string) => string
    }
  }
}

const { IOSConfig } = require("expo/config-plugins") as ConfigPluginsModule

interface EntitlementsPlist {
  readonly "aps-environment"?: string
  readonly "com.apple.developer.applesignin"?: readonly string[]
  readonly "keychain-access-groups"?: readonly string[]
}

interface InfoPlist {
  readonly VibestPushKeychainGroup?: string
}

interface PluginModule {
  readonly applyEntitlements: (entitlements: EntitlementsPlist, bundleId: string) => EntitlementsPlist
  readonly applyInfoPlist: (infoPlist: InfoPlist, bundleId: string) => InfoPlist
  readonly applyXcodeTarget: (
    project: XcodeProject,
    options: { readonly bundleId: string; readonly version: string; readonly buildNumber: string },
  ) => XcodeProject
}

const plugin = require("../plugins/notification-service.js") as PluginModule

const MINIMAL_PBXPROJ = `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tclasses = {
\t};
\tobjectVersion = 54;
\tobjects = {

/* Begin PBXBuildFile section */
/* End PBXBuildFile section */

/* Begin PBXContainerItemProxy section */
/* End PBXContainerItemProxy section */

/* Begin PBXCopyFilesBuildPhase section */
/* End PBXCopyFilesBuildPhase section */

/* Begin PBXFileReference section */
\t\t13B07F961A680F5B00A75B9A /* Vibest.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Vibest.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */

/* Begin PBXFrameworksBuildPhase section */
\t\t13B07F8C1A680F5B00A75B9A /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXFrameworksBuildPhase section */

/* Begin PBXGroup section */
\t\t83CBB9F61A601CBA00E9B192 = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t83CBBA001A601CBA00E9B192 /* Products */,
\t\t\t);
\t\t\tsourceTree = "<group>";
\t\t};
\t\t83CBBA001A601CBA00E9B192 /* Products */ = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t13B07F961A680F5B00A75B9A /* Vibest.app */,
\t\t\t);
\t\t\tname = Products;
\t\t\tsourceTree = "<group>";
\t\t};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
\t\t13B07F861A680F5B00A75B9A /* Vibest */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Vibest" */;
\t\t\tbuildPhases = (
\t\t\t\t13B07F871A680F5B00A75B9A /* Sources */,
\t\t\t\t13B07F8C1A680F5B00A75B9A /* Frameworks */,
\t\t\t\t13B07F8E1A680F5B00A75B9A /* Resources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);
\t\t\tname = Vibest;
\t\t\tproductName = Vibest;
\t\t\tproductReference = 13B07F961A680F5B00A75B9A /* Vibest.app */;
\t\t\tproductType = "com.apple.product-type.application";
\t\t};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
\t\t83CBB9F71A601CBA00E9B192 /* Project object */ = {
\t\t\tisa = PBXProject;
\t\t\tattributes = {
\t\t\t\tTargetAttributes = {
\t\t\t\t\t13B07F861A680F5B00A75B9A = {
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t};
\t\t\t};
\t\t\tbuildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Vibest" */;
\t\t\tcompatibilityVersion = "Xcode 12.0";
\t\t\tdevelopmentRegion = en;
\t\t\thasScannedForEncodings = 0;
\t\t\tknownRegions = (
\t\t\t\ten,
\t\t\t);
\t\t\tmainGroup = 83CBB9F61A601CBA00E9B192;
\t\t\tproductRefGroup = 83CBBA001A601CBA00E9B192 /* Products */;
\t\t\tprojectDirPath = "";
\t\t\tprojectRoot = "";
\t\t\ttargets = (
\t\t\t\t13B07F861A680F5B00A75B9A /* Vibest */,
\t\t\t);
\t\t};
/* End PBXProject section */

/* Begin PBXResourcesBuildPhase section */
\t\t13B07F8E1A680F5B00A75B9A /* Resources */ = {
\t\t\tisa = PBXResourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXResourcesBuildPhase section */

/* Begin PBXSourcesBuildPhase section */
\t\t13B07F871A680F5B00A75B9A /* Sources */ = {
\t\t\tisa = PBXSourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXSourcesBuildPhase section */

/* Begin PBXTargetDependency section */
/* End PBXTargetDependency section */

/* Begin XCBuildConfiguration section */
\t\t13B07F941A680F5B00A75B9A /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = dev.vibest.mobile;
\t\t\t\tPRODUCT_NAME = Vibest;
\t\t\t};
\t\t\tname = Debug;
\t\t};
\t\t13B07F951A680F5B00A75B9A /* Release */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = dev.vibest.mobile;
\t\t\t\tPRODUCT_NAME = Vibest;
\t\t\t};
\t\t\tname = Release;
\t\t};
\t\t83CBBA201A601CBA00E9B192 /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t};
\t\t\tname = Debug;
\t\t};
\t\t83CBBA211A601CBA00E9B192 /* Release */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t};
\t\t\tname = Release;
\t\t};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
\t\t13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Vibest" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t13B07F941A680F5B00A75B9A /* Debug */,
\t\t\t\t13B07F951A680F5B00A75B9A /* Release */,
\t\t\t);
\t\t\tdefaultConfigurationIsVisible = 0;
\t\t\tdefaultConfigurationName = Release;
\t\t};
\t\t83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Vibest" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t83CBBA201A601CBA00E9B192 /* Debug */,
\t\t\t\t83CBBA211A601CBA00E9B192 /* Release */,
\t\t\t);
\t\t\tdefaultConfigurationIsVisible = 0;
\t\t\tdefaultConfigurationName = Release;
\t\t};
/* End XCConfigurationList section */
\t};
\trootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`

const buildConfigsByName = (project: XcodeProject, listId: string) =>
  Object.fromEntries(
    IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, listId).map(([, config]) => [
      IOSConfig.XcodeUtils.unquote(config.name),
      config.buildSettings,
    ]),
  )

describe("notification service config plugin and native push key", () => {
  it("reads the X25519 public key from the native VibestPush module", async () => {
    expect(await readPushPublicKey()).toBe("Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=")
  })

  it("keeps the app's own keychain group first and writes the shared group to entitlements and both Info.plists", () => {
    const first = plugin.applyEntitlements({ "aps-environment": "development" }, "dev.vibest.mobile")

    expect(first).toEqual({
      "aps-environment": "development",
      "com.apple.developer.applesignin": ["Default"],
      "keychain-access-groups": [
        "$(AppIdentifierPrefix)dev.vibest.mobile",
        "$(AppIdentifierPrefix)dev.vibest.mobile.push",
      ],
    })
    expect(plugin.applyEntitlements(first, "dev.vibest.mobile")).toEqual(first)

    const plist = plugin.applyInfoPlist({}, "dev.vibest.mobile")

    expect(plist).toEqual({ VibestPushKeychainGroup: "$(AppIdentifierPrefix)dev.vibest.mobile.push" })
    expect(plugin.applyInfoPlist(plist, "dev.vibest.mobile")).toEqual(plist)

    const extensionPlist = fs.readFileSync(
      path.resolve(import.meta.dirname, "../modules/vibest-push/extension/Info.plist"),
      "utf8",
    )

    expect(extensionPlist).toContain("<key>VibestPushKeychainGroup</key>")
    expect(extensionPlist).toContain("<string>$(AppIdentifierPrefix)dev.vibest.mobile.push</string>")
  })

  it("adds the NotificationService target to a real Xcode project and updates it idempotently across two prebuilds", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-push-plugin-"))

    try {
      const xcodeprojDir = path.join(root, "ios", "Vibest.xcodeproj")
      const pbxprojPath = path.join(xcodeprojDir, "project.pbxproj")

      fs.mkdirSync(xcodeprojDir, { recursive: true })
      fs.writeFileSync(pbxprojPath, MINIMAL_PBXPROJ, "utf8")

      const first = IOSConfig.XcodeUtils.getPbxproj(root)

      plugin.applyXcodeTarget(first, { bundleId: "dev.vibest.mobile", version: "0.0.1", buildNumber: "42" })
      fs.writeFileSync(pbxprojPath, first.writeSync(), "utf8")

      const afterFirst = IOSConfig.XcodeUtils.getPbxproj(root)
      const firstTargets = IOSConfig.Target.getNativeTargets(afterFirst)

      expect(firstTargets.map(([, target]) => IOSConfig.XcodeUtils.unquote(target.name))).toEqual([
        "Vibest",
        "NotificationService",
      ])

      const [, mainFirst] = firstTargets.find(([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === "Vibest")!

      const [, extFirst] = firstTargets.find(
        ([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === "NotificationService",
      )!

      expect(extFirst.buildPhases).toHaveLength(3)
      expect(mainFirst.dependencies).toHaveLength(1)
      expect(mainFirst.buildPhases.filter(({ comment }) => comment === "Copy Files")).toHaveLength(1)

      const firstConfigs = buildConfigsByName(afterFirst, extFirst.buildConfigurationList)

      expect(firstConfigs.Debug).toMatchObject({
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_ENTITLEMENTS: '"NotificationService/NotificationService.entitlements"',
        CURRENT_PROJECT_VERSION: '"42"',
        INFOPLIST_FILE: '"NotificationService/Info.plist"',
        IPHONEOS_DEPLOYMENT_TARGET: "17.5",
        MARKETING_VERSION: '"0.0.1"',
        PRODUCT_BUNDLE_IDENTIFIER: '"dev.vibest.mobile.notifications"',
        SKIP_INSTALL: "YES",
        SWIFT_OPTIMIZATION_LEVEL: '"-Onone"',
        SWIFT_VERSION: "5.0",
      })
      expect(firstConfigs.Release).toMatchObject({
        CURRENT_PROJECT_VERSION: '"42"',
        MARKETING_VERSION: '"0.0.1"',
        SWIFT_COMPILATION_MODE: "wholemodule",
        SWIFT_OPTIMIZATION_LEVEL: '"-O"',
      })

      const sourcesPhaseId = extFirst.buildPhases.find(({ comment }) => comment === "Sources")!.value
      const sourcesPhase = afterFirst.hash.project.objects.PBXSourcesBuildPhase[sourcesPhaseId]

      expect(sourcesPhase?.files).toHaveLength(3)

      const fileRefs = Object.entries(afterFirst.hash.project.objects.PBXFileReference).filter(
        ([key]) => !key.endsWith("_comment"),
      )

      const entitlementsRef = fileRefs.find(
        ([, entry]) => IOSConfig.XcodeUtils.unquote(String(entry.path ?? "")) === "NotificationService.entitlements",
      )

      expect(entitlementsRef?.[1]).toMatchObject({ lastKnownFileType: "text.plist.entitlements" })

      const buildFiles = Object.entries(afterFirst.hash.project.objects.PBXBuildFile).filter(
        ([key]) => !key.endsWith("_comment"),
      )

      const appexBuildFile = buildFiles.find(([, entry]) => entry.fileRef === extFirst.productReference)

      expect(appexBuildFile?.[1]).toMatchObject({ settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] } })

      plugin.applyXcodeTarget(afterFirst, { bundleId: "dev.vibest.mobile", version: "0.0.2", buildNumber: "43" })
      fs.writeFileSync(pbxprojPath, afterFirst.writeSync(), "utf8")

      const afterSecond = IOSConfig.XcodeUtils.getPbxproj(root)
      const secondTargets = IOSConfig.Target.getNativeTargets(afterSecond)

      expect(secondTargets.map(([, target]) => IOSConfig.XcodeUtils.unquote(target.name))).toEqual([
        "Vibest",
        "NotificationService",
      ])

      const [, mainSecond] = secondTargets.find(([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === "Vibest")!

      const [, extSecond] = secondTargets.find(
        ([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === "NotificationService",
      )!

      expect(extSecond.buildPhases).toHaveLength(3)
      expect(mainSecond.dependencies).toHaveLength(1)
      expect(mainSecond.buildPhases.filter(({ comment }) => comment === "Copy Files")).toHaveLength(1)

      const secondConfigs = buildConfigsByName(afterSecond, extSecond.buildConfigurationList)

      expect(secondConfigs.Debug).toMatchObject({
        CURRENT_PROJECT_VERSION: '"43"',
        MARKETING_VERSION: '"0.0.2"',
      })
      expect(secondConfigs.Release).toMatchObject({
        CURRENT_PROJECT_VERSION: '"43"',
        MARKETING_VERSION: '"0.0.2"',
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
