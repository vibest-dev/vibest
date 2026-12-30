const fs = require("node:fs")
const path = require("node:path")

const {
  IOSConfig,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins")

const TARGET_NAME = "NotificationService"
const EXTENSION_SUFFIX = "notifications"
const KEYCHAIN_SUFFIX = "push"
const KEYCHAIN_GROUP_KEY = "VibestPushKeychainGroup"
const DEPLOYMENT_TARGET = "17.5"
const SWIFT_FILES = ["NotificationService.swift", "PushSealing.swift", "PushKeychain.swift"]
const GROUP_FILES = [...SWIFT_FILES, "Info.plist", "NotificationService.entitlements"]

const sharedKeychainGroup = (bundleId) => `$(AppIdentifierPrefix)${bundleId}.${KEYCHAIN_SUFFIX}`

const applyEntitlements = (entitlements, bundleId) => {
  const own = `$(AppIdentifierPrefix)${bundleId}`
  const shared = sharedKeychainGroup(bundleId)
  const existing = Array.isArray(entitlements["keychain-access-groups"]) ? entitlements["keychain-access-groups"] : []
  const groups = [...existing]

  if (!groups.includes(own)) groups.unshift(own)

  if (!groups.includes(shared)) groups.push(shared)

  return {
    ...entitlements,
    "com.apple.developer.applesignin": ["Default"],
    "keychain-access-groups": groups,
  }
}

const applyInfoPlist = (infoPlist, bundleId) => ({
  ...infoPlist,
  [KEYCHAIN_GROUP_KEY]: sharedKeychainGroup(bundleId),
})

const findNativeTarget = (project, name) =>
  IOSConfig.Target.getNativeTargets(project).find(
    ([, target]) => IOSConfig.XcodeUtils.unquote(target.name) === name,
  )?.[1] ?? null

const configureBuildSettings = (project, nativeTarget, { extensionBundleId, version, buildNumber }) => {
  const configurations = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(
    project,
    nativeTarget.buildConfigurationList,
  )

  for (const [, config] of configurations) {
    if (!config?.buildSettings) continue

    const settings = config.buildSettings

    settings.APPLICATION_EXTENSION_API_ONLY = "YES"
    settings.CLANG_ENABLE_MODULES = "YES"
    settings.CODE_SIGN_ENTITLEMENTS = `"${TARGET_NAME}/NotificationService.entitlements"`
    settings.CODE_SIGN_STYLE = "Automatic"
    settings.CURRENT_PROJECT_VERSION = `"${buildNumber}"`
    settings.GENERATE_INFOPLIST_FILE = "NO"
    settings.INFOPLIST_FILE = `"${TARGET_NAME}/Info.plist"`
    settings.IPHONEOS_DEPLOYMENT_TARGET = DEPLOYMENT_TARGET
    settings.MARKETING_VERSION = `"${version}"`
    settings.PRODUCT_BUNDLE_IDENTIFIER = `"${extensionBundleId}"`
    settings.PRODUCT_NAME = `"${TARGET_NAME}"`
    settings.SKIP_INSTALL = "YES"
    settings.SWIFT_VERSION = "5.0"
    settings.TARGETED_DEVICE_FAMILY = '"1,2"'

    if (IOSConfig.XcodeUtils.unquote(config.name) === "Debug") {
      settings.SWIFT_OPTIMIZATION_LEVEL = '"-Onone"'
    } else {
      settings.SWIFT_OPTIMIZATION_LEVEL = '"-O"'
      settings.SWIFT_COMPILATION_MODE = "wholemodule"
    }
  }
}

const applyXcodeTarget = (project, { bundleId, version, buildNumber }) => {
  const extensionBundleId = `${bundleId}.${EXTENSION_SUFFIX}`
  const existing = findNativeTarget(project, TARGET_NAME)

  if (existing) {
    configureBuildSettings(project, existing, { extensionBundleId, version, buildNumber })

    return project
  }

  const group = project.addPbxGroup(GROUP_FILES, TARGET_NAME, TARGET_NAME)

  project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup)

  const target = project.addTarget(TARGET_NAME, "app_extension", TARGET_NAME, extensionBundleId)

  project.addBuildPhase(SWIFT_FILES, "PBXSourcesBuildPhase", "Sources", target.uuid)
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid)
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid)
  project.addTargetAttribute("ProvisioningStyle", "Automatic", target)

  const fileRefs = project.pbxFileReferenceSection()

  for (const [key, entry] of Object.entries(fileRefs)) {
    if (key.endsWith("_comment")) continue

    if (entry?.path && IOSConfig.XcodeUtils.unquote(entry.path) === "NotificationService.entitlements")
      entry.lastKnownFileType = "text.plist.entitlements"
  }

  const buildFiles = project.pbxBuildFileSection()

  for (const [key, entry] of Object.entries(buildFiles)) {
    if (key.endsWith("_comment")) continue

    if (entry?.fileRef === target.pbxNativeTarget.productReference)
      entry.settings = { ATTRIBUTES: ["RemoveHeadersOnCopy"] }
  }

  configureBuildSettings(project, target.pbxNativeTarget, { extensionBundleId, version, buildNumber })

  return project
}

const copyExtensionFiles = (projectRoot, platformProjectRoot) => {
  const targetDir = path.join(platformProjectRoot, TARGET_NAME)
  const moduleRoot = path.join(projectRoot, "modules", "vibest-push")

  fs.mkdirSync(targetDir, { recursive: true })

  for (const name of [
    "NotificationService.swift",
    "PushSealing.swift",
    "Info.plist",
    "NotificationService.entitlements",
  ])
    fs.copyFileSync(path.join(moduleRoot, "extension", name), path.join(targetDir, name))

  fs.copyFileSync(path.join(moduleRoot, "ios", "PushKeychain.swift"), path.join(targetDir, "PushKeychain.swift"))
}

const withNotificationService = (config) => {
  const bundleId = config.ios?.bundleIdentifier ?? "dev.vibest.mobile"
  const version = config.version ?? "0.0.1"
  const buildNumber = String(config.ios?.buildNumber ?? "1")

  const withGroups = withEntitlementsPlist(config, (entry) => {
    entry.modResults = applyEntitlements(entry.modResults, bundleId)

    return entry
  })

  const withPlist = withInfoPlist(withGroups, (entry) => {
    entry.modResults = applyInfoPlist(entry.modResults, bundleId)

    return entry
  })

  const withFiles = withDangerousMod(withPlist, [
    "ios",
    (entry) => {
      copyExtensionFiles(entry.modRequest.projectRoot, entry.modRequest.platformProjectRoot)

      return entry
    },
  ])

  return withXcodeProject(withFiles, (entry) => {
    entry.modResults = applyXcodeTarget(entry.modResults, { bundleId, version, buildNumber })

    return entry
  })
}

Object.assign(withNotificationService, { applyEntitlements, applyInfoPlist, applyXcodeTarget })

module.exports = withNotificationService
