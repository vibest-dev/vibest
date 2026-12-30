import ExpoModulesCore

public final class VibestPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VibestPush")

    AsyncFunction("publicKey") { () throws -> String in
      try PushKeychain.publicKeyBase64()
    }
  }
}
