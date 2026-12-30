import ExpoModulesCore
import Foundation
import Network

private let chunk: UInt32 = 64 * 1024

final class Line: SharedObject {
  let connection: Connection
  let stream: BiStream

  init(connection: Connection, stream: BiStream) {
    self.connection = connection
    self.stream = stream
    super.init()
  }

  func close() {
    try? connection.close(errorCode: 0, reason: Data())
  }

  override func sharedObjectWillRelease() {
    close()
  }
}

private actor Door {
  private var opening: Task<Endpoint, Error>?

  func open(key: Data, relays: [String]) async throws -> Endpoint {
    if let opening {
      return try await opening.value
    }
    let task = Task {
      try await Endpoint.bind(
        options: EndpointOptions(
          preset: relays.isEmpty ? presetN0() : presetMinimal(),
          secretKey: key,
          relayMode: relays.isEmpty ? nil : try RelayMode.customFromUrls(urls: relays)
        ))
    }
    opening = task

    do {
      return try await task.value
    } catch {
      opening = nil
      throw error
    }
  }

  func shut() {
    let held = opening
    opening = nil
    Task { try? await held?.value.close() }
  }
}

public final class VibestIrohModule: Module {
  private let door = Door()
  private let monitor = NWPathMonitor()
  private var offline = false

  public func definition() -> ModuleDefinition {
    Name("VibestIroh")

    Events("networkBack", "networkLost")

    OnCreate {
      monitor.pathUpdateHandler = { [weak self] path in
        let lost = path.status == .unsatisfied
        let wasOffline = self?.offline ?? false
        self?.offline = lost

        if path.status == .satisfied {
          self?.sendEvent("networkBack")
        } else if lost && !wasOffline {
          self?.sendEvent("networkLost")
        }
      }
      monitor.start(queue: .global())
    }

    OnDestroy { monitor.cancel() }

    Function("newKey") { () -> Data in SecretKey.generate().toBytes() }

    AsyncFunction("dial") {
      (key: Data, relays: [String], peer: String, relay: String, addresses: [String], alpn: String) async throws -> Line in
      if self.offline {
        throw Exception(name: "Offline", description: "network is unreachable")
      }
      let address = EndpointAddr(id: try EndpointId.fromString(s: peer), relayUrl: relay, addresses: addresses)
      let connection = try await self.door.open(key: key, relays: relays).connect(addr: address, alpn: Data(alpn.utf8))

      return Line(connection: connection, stream: try await connection.openBi())
    }

    AsyncFunction("shut") { () async in await self.door.shut() }

    Class(Line.self) {
      AsyncFunction("read") { (line: Line) async throws -> Data in try await line.stream.recv().read(sizeLimit: chunk) }
      AsyncFunction("write") { (line: Line, bytes: Data) async throws in try await line.stream.send().writeAll(buf: bytes) }
      AsyncFunction("closed") { (line: Line) async -> String in await line.connection.closed() }
      Function("close") { (line: Line) in line.close() }
      Function("paths") { (line: Line) -> [[String: Any]] in
        line.connection.paths().map {
          ["selected": $0.isSelected, "relay": $0.isRelay, "address": $0.remoteAddr, "rttMs": Double($0.rttMs)]
        }
      }
    }
  }
}
