const { getDefaultConfig } = require("expo/metro-config")
const path = require("node:path")

const projectRoot = __dirname
const workspaceRoot = path.resolve(projectRoot, "../..")
const config = getDefaultConfig(projectRoot)

config.watchFolders = [workspaceRoot]

config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
]

config.resolver.unstable_enablePackageExports = true

config.resolver.sourceExts = [...config.resolver.sourceExts, "ts", "tsx"]

const previous = config.resolver.resolveRequest

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith(".") && moduleName.endsWith(".ts"))
    return context.resolveRequest(context, moduleName.slice(0, -3), platform)

  if (moduleName.startsWith(".") && moduleName.endsWith(".tsx"))
    return context.resolveRequest(context, moduleName.slice(0, -4), platform)

  if (previous) return previous(context, moduleName, platform)

  return context.resolveRequest(context, moduleName, platform)
}

module.exports = config
