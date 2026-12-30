package dev.vibest.iroh

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import computer.iroh.BiStream
import computer.iroh.Connection
import computer.iroh.Endpoint
import computer.iroh.EndpointAddr
import computer.iroh.EndpointId
import computer.iroh.EndpointOptions
import computer.iroh.IrohAndroid
import computer.iroh.RelayMode
import computer.iroh.SecretKey
import computer.iroh.presetMinimal
import computer.iroh.presetN0
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val CHUNK = 65536u

class Line(connection: Connection, val stream: BiStream) : SharedRef<Connection>(connection) {
  fun close() {
    runCatching { ref.close(0, ByteArray(0)) }
  }

  override fun sharedObjectDidRelease() = close()
}

class VibestIrohModule : Module() {
  private val lock = Mutex()
  private var endpoint: Endpoint? = null
  @Volatile private var offline = false

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val network
    get() = context.getSystemService(ConnectivityManager::class.java)

  // Android tells the native part of iroh nothing about the network.
  private val changes = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      offline = false
      changed()
      sendEvent("networkBack")
    }
    override fun onLost(network: Network) {
      changed()
      val active = runCatching { this@VibestIrohModule.network.activeNetwork }.getOrNull()
      if (active == null || active == network) {
        offline = true
        sendEvent("networkLost")
      }
    }
    override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) = changed()
  }

  private fun changed() {
    val open = endpoint ?: return
    appContext.backgroundCoroutineScope.launch { runCatching { open.networkChange() } }
  }

  private suspend fun open(key: ByteArray, relays: List<String>): Endpoint = lock.withLock {
    endpoint ?: Endpoint.bind(
      EndpointOptions(
        preset = if (relays.isEmpty()) presetN0() else presetMinimal(),
        secretKey = key,
        relayMode = if (relays.isEmpty()) null else RelayMode.customFromUrls(relays),
      ),
    ).also { endpoint = it }
  }

  override fun definition() = ModuleDefinition {
    Name("VibestIroh")

    Events("networkBack", "networkLost")

    OnCreate {
      IrohAndroid.installAndroidContext(context)
      network.registerDefaultNetworkCallback(changes)
    }

    OnDestroy {
      network.unregisterNetworkCallback(changes)
    }

    Function("newKey") { SecretKey.generate().toBytes() }

    AsyncFunction("dial") Coroutine { key: ByteArray, relays: List<String>, peer: String, relay: String, addresses: List<String>, protocol: String ->
      if (offline || network.activeNetwork == null) throw CodedException("network is unreachable")
      val connection = open(key, relays).connect(
        EndpointAddr(EndpointId.fromString(peer), relay, addresses),
        protocol.toByteArray(),
      )

      return@Coroutine Line(connection, connection.openBi())
    }

    AsyncFunction("shut") Coroutine { ->
      val held = lock.withLock { endpoint.also { endpoint = null } }

      if (held != null) appContext.backgroundCoroutineScope.launch { runCatching { held.shutdown() } }
    }

    Class(Line::class) {
      AsyncFunction("read") Coroutine { line: Line -> line.stream.recv().read(CHUNK) }
      AsyncFunction("write") Coroutine { line: Line, bytes: ByteArray -> line.stream.send().writeAll(bytes) }
      AsyncFunction("closed") Coroutine { line: Line -> line.ref.closed() }
      Function("close") { line: Line -> line.close() }
      Function("paths") { line: Line ->
        line.ref.paths().map {
          mapOf(
            "selected" to it.isSelected,
            "relay" to it.isRelay,
            "address" to it.remoteAddr,
            "rttMs" to it.rttMs.toDouble(),
          )
        }
      }
    }
  }
}
