package com.sorynth.app.sorynth

import android.content.Context
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * Flutter MethodChannel / EventChannel bridge to [SorynthMeshForegroundService].
 * Keeps BLE GATT Server + advertising running inside the Foreground Service even when
 * the Flutter activity closes or has not been reopened after boot.
 */
class BleMeshPeripheralPlugin(
    private val context: Context,
    messenger: BinaryMessenger
) : MethodChannel.MethodCallHandler, EventChannel.StreamHandler {

    companion object {
        private const val METHOD_CHANNEL = "com.sorynth.app/ble_mesh_peripheral"
        private const val EVENT_CHANNEL = "com.sorynth.app/ble_mesh_peripheral_events"
    }

    private val methodChannel = MethodChannel(messenger, METHOD_CHANNEL)
    private val eventChannel = EventChannel(messenger, EVENT_CHANNEL)
    private var eventSink: EventChannel.EventSink? = null

    init {
        methodChannel.setMethodCallHandler(this)
        eventChannel.setStreamHandler(this)
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        eventSink = events
        SorynthMeshForegroundService.attachUiListener { map ->
            eventSink?.success(map)
        }
    }

    override fun onCancel(arguments: Any?) {
        eventSink = null
        SorynthMeshForegroundService.detachUiListener()
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "start" -> {
                val peerId = call.argument<String>("peerId") ?: "PH_0000"
                val isOnline = call.argument<Boolean>("isOnline") ?: false
                val pendingCount = call.argument<Int>("pendingCount") ?: 0
                val supabaseUrl = call.argument<String>("supabaseUrl")
                val supabaseKey = call.argument<String>("supabaseAnonKey")
                val ok = SorynthMeshForegroundService.startOrUpdate(
                    context = context.applicationContext,
                    peerId = peerId,
                    isOnline = isOnline,
                    pendingCount = pendingCount,
                    supabaseUrl = supabaseUrl,
                    supabaseKey = supabaseKey
                )
                result.success(ok)
            }
            "updateState" -> {
                val peerId = call.argument<String>("peerId") ?: "PH_0000"
                val isOnline = call.argument<Boolean>("isOnline") ?: false
                val pendingCount = call.argument<Int>("pendingCount") ?: 0
                val ok = SorynthMeshForegroundService.startOrUpdate(
                    context = context.applicationContext,
                    peerId = peerId,
                    isOnline = isOnline,
                    pendingCount = pendingCount
                )
                result.success(ok)
            }
            "notify" -> {
                val address = call.argument<String>("deviceAddress")
                val payload = call.argument<String>("payload") ?: ""
                val svc = SorynthMeshForegroundService.instance
                val ok = svc?.sendNotification(address, payload) ?: false
                result.success(ok)
            }
            "drainNativeQueue" -> {
                val drained = SorynthMeshForegroundService.drainNativeQueue(context.applicationContext)
                result.success(drained)
            }
            "markDelivered" -> {
                val emergencyId = call.argument<String>("emergencyId") ?: ""
                if (emergencyId.isNotEmpty()) {
                    SorynthMeshForegroundService.markDeliveredAndRemove(
                        context.applicationContext,
                        emergencyId
                    )
                }
                result.success(true)
            }
            "stop" -> {
                SorynthMeshForegroundService.stopService(context.applicationContext)
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }

    fun detachUi() {
        eventSink = null
        SorynthMeshForegroundService.detachUiListener()
        methodChannel.setMethodCallHandler(null)
        eventChannel.setStreamHandler(null)
    }

    fun stopAll() {
        detachUi()
        SorynthMeshForegroundService.stopService(context.applicationContext)
    }
}
