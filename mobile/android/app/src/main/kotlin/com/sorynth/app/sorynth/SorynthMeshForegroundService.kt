package com.sorynth.app.sorynth

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors

/**
 * Persistent Android Foreground Service owning the SORYNTH BLE Mesh GATT Server + Advertiser.
 * Keeps BLE mesh relay active even when the user closes or never opens the Flutter UI:
 * - Reassembles `#SORYNTH#` CRC-16/IBM chunks & ATT Prepared Writes cleanly
 * - Serializes GATT TX notifications via `onNotificationSent` so chunk ACKs are never dropped
 * - Headlessly uploads received offline SOS alerts to Supabase `submit_sos_alert` when internet
 *   is available, or stores them durably and flushes them as soon as network recovers.
 */
class SorynthMeshForegroundService : Service() {

    companion object {
        private const val PREFS_NAME = "sorynth_native_mesh_prefs"
        private const val KEY_PEER_ID = "peer_id"
        private const val KEY_SUPABASE_URL = "supabase_url"
        private const val KEY_SUPABASE_KEY = "supabase_key"
        private const val KEY_NATIVE_QUEUE = "native_queue_json"
        private const val KEY_DELIVERED_IDS = "native_delivered_ids_json"

        private const val DEFAULT_SUPABASE_URL = "https://pmkwudzlyvaegwmugmoy.supabase.co"
        private const val DEFAULT_SUPABASE_KEY = "sb_publishable_g9JmugniAZgkgz4LSKgRHg_cEsJsnpD"

        private const val CHANNEL_ID = "sorynth_mesh_relay"
        private const val NOTIF_ID = 4109

        private val SERVICE_UUID = UUID.fromString("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
        // 16-bit Service Data UUID (2 bytes) keeps ScanResponse <= 19 bytes (well within 31-byte BLE cap)
        private val SCAN_RESP_UUID = UUID.fromString("00006E40-0000-1000-8000-00805F9B34FB")
        private val RX_CHAR_UUID = UUID.fromString("6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
        private val TX_CHAR_UUID = UUID.fromString("6E400003-B5A3-F393-E0A9-E50E24DCCA9E")
        private val CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805F9B34FB")
        private const val MANUFACTURER_ID = 0xFFFF

        private const val EXTRA_ACTION = "sorynth_mesh_action"
        private const val ACTION_START_OR_UPDATE = "start_or_update"
        private const val ACTION_STOP = "stop"
        private const val EXTRA_PEER_ID = "peer_id"
        private const val EXTRA_IS_ONLINE = "is_online"
        private const val EXTRA_PENDING_COUNT = "pending_count"
        private const val EXTRA_SUPABASE_URL = "supabase_url"
        private const val EXTRA_SUPABASE_KEY = "supabase_key"

        @Volatile
        var instance: SorynthMeshForegroundService? = null
            private set

        @Volatile
        private var uiEventListener: ((Map<String, Any>) -> Unit)? = null

        fun attachUiListener(listener: ((Map<String, Any>) -> Unit)?) {
            uiEventListener = listener
        }

        fun detachUiListener() {
            uiEventListener = null
        }

        fun startFromBackground(context: Context) {
            startOrUpdate(
                context = context,
                peerId = null,
                isOnline = null,
                pendingCount = null,
                supabaseUrl = null,
                supabaseKey = null
            )
        }

        fun startOrUpdate(
            context: Context,
            peerId: String? = null,
            isOnline: Boolean? = null,
            pendingCount: Int? = null,
            supabaseUrl: String? = null,
            supabaseKey: String? = null
        ): Boolean {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val resolvedPeerId = if (!peerId.isNullOrBlank()) {
                peerId.also { prefs.edit().putString(KEY_PEER_ID, it).apply() }
            } else {
                prefs.getString(KEY_PEER_ID, null) ?: generatePeerId().also {
                    prefs.edit().putString(KEY_PEER_ID, it).apply()
                }
            }

            if (!supabaseUrl.isNullOrBlank() || !supabaseKey.isNullOrBlank()) {
                prefs.edit().apply {
                    if (!supabaseUrl.isNullOrBlank()) putString(KEY_SUPABASE_URL, supabaseUrl)
                    if (!supabaseKey.isNullOrBlank()) putString(KEY_SUPABASE_KEY, supabaseKey)
                }.apply()
            }

            val svc = instance
            if (svc != null && svc.gattServer != null) {
                svc.applyRuntimeState(
                    peerId = resolvedPeerId,
                    isOnline = isOnline ?: svc.checkSystemOnline(),
                    dartPendingCount = pendingCount
                )
                return true
            }

            val intent = Intent(context, SorynthMeshForegroundService::class.java).apply {
                putExtra(EXTRA_ACTION, ACTION_START_OR_UPDATE)
                putExtra(EXTRA_PEER_ID, resolvedPeerId)
                if (isOnline != null) putExtra(EXTRA_IS_ONLINE, isOnline)
                if (pendingCount != null) putExtra(EXTRA_PENDING_COUNT, pendingCount)
                if (!supabaseUrl.isNullOrBlank()) putExtra(EXTRA_SUPABASE_URL, supabaseUrl)
                if (!supabaseKey.isNullOrBlank()) putExtra(EXTRA_SUPABASE_KEY, supabaseKey)
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                true
            } catch (e: Exception) {
                android.util.Log.w("SorynthMeshSvc", "Failed to start foreground service: ${e.message}")
                false
            }
        }

        fun markDeliveredAndRemove(context: Context, emergencyId: String) {
            if (emergencyId.isBlank()) return
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            synchronized(PREFS_NAME) {
                // Add to delivered ledger
                val deliveredArr = try {
                    JSONArray(prefs.getString(KEY_DELIVERED_IDS, "[]") ?: "[]")
                } catch (_: Exception) {
                    JSONArray()
                }
                val updatedDelivered = JSONArray()
                updatedDelivered.put(emergencyId)
                for (i in 0 until deliveredArr.length()) {
                    if (updatedDelivered.length() >= 64) break
                    val s = deliveredArr.optString(i, "")
                    if (s.isNotEmpty() && !s.equals(emergencyId, ignoreCase = true)) {
                        updatedDelivered.put(s)
                    }
                }
                // Remove from native queue
                val queueArr = try {
                    JSONArray(prefs.getString(KEY_NATIVE_QUEUE, "[]") ?: "[]")
                } catch (_: Exception) {
                    JSONArray()
                }
                val updatedQueue = JSONArray()
                for (i in 0 until queueArr.length()) {
                    val existing = queueArr.optJSONObject(i) ?: continue
                    if (!existing.optString("id", "").equals(emergencyId, ignoreCase = true)) {
                        updatedQueue.put(existing)
                    }
                }
                prefs.edit()
                    .putString(KEY_DELIVERED_IDS, updatedDelivered.toString())
                    .putString(KEY_NATIVE_QUEUE, updatedQueue.toString())
                    .apply()
            }
            instance?.let { svc ->
                svc.refreshAdvertisementState(svc.checkSystemOnline())
            }
        }

        fun stopService(context: Context) {
            val intent = Intent(context, SorynthMeshForegroundService::class.java).apply {
                putExtra(EXTRA_ACTION, ACTION_STOP)
            }
            try {
                context.stopService(intent)
            } catch (_: Exception) {}
        }

        fun drainNativeQueue(context: Context): List<String> {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            synchronized(PREFS_NAME) {
                val raw = prefs.getString(KEY_NATIVE_QUEUE, "[]") ?: "[]"
                val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
                val out = ArrayList<String>(arr.length())
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i, "")
                    if (s.isNotEmpty()) out.add(s)
                }
                prefs.edit().putString(KEY_NATIVE_QUEUE, "[]").apply()
                return out
            }
        }

        private fun generatePeerId(): String {
            val bytes = ByteArray(2)
            SecureRandom().nextBytes(bytes)
            return "PH_" + bytes.joinToString("") { "%02X".format(it) }
        }
    }

    private data class ChunkSession(
        val msgId: String,
        val totalChunks: Int,
        val chunks: MutableMap<Int, String> = HashMap(),
        var updatedAtMs: Long = System.currentTimeMillis()
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val workerExecutor = Executors.newSingleThreadExecutor()

    private var gattServer: BluetoothGattServer? = null
    private var txCharacteristic: BluetoothGattCharacteristic? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    @Volatile
    private var isAdvertising = false
    @Volatile
    private var advFallbackAttempted = false

    @Volatile
    private var currentPeerId = "PH_0000"
    @Volatile
    private var currentIsOnline = false
    @Volatile
    private var uiPendingCount = 0
    @Volatile
    private var lastAdvPeerId = ""
    @Volatile
    private var lastAdvIsOnline = false
    @Volatile
    private var lastAdvPendingCount = -1

    private val connectedDevices = ConcurrentHashMap<String, BluetoothDevice>()
    private val subscribedAddresses = ConcurrentHashMap.newKeySet<String>()
    private val deviceMtu = ConcurrentHashMap<String, Int>()
    private val preparedBuffers = ConcurrentHashMap<String, ByteArrayOutputStream>()
    private val notifyQueues = ConcurrentHashMap<String, ConcurrentLinkedQueue<ByteArray>>()
    private val notifyInFlight = ConcurrentHashMap<String, Boolean>()
    private val notifyWatchdogs = ConcurrentHashMap<String, Runnable>()
    private val headlessSessions = ConcurrentHashMap<String, ChunkSession>()

    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var btReceiverRegistered = false

    private val btStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == BluetoothAdapter.ACTION_STATE_CHANGED) {
                val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                if (state == BluetoothAdapter.STATE_ON) {
                    mainHandler.postDelayed({ ensureGattAndAdvertising() }, 400L)
                } else if (state == BluetoothAdapter.STATE_OFF) {
                    isAdvertising = false
                    closeGattServerOnly()
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        ensureNotificationChannel()
        startForegroundSafely("Ready to forward nearby offline SOS alerts")
        registerConnectivityWatcher()
        try {
            registerReceiver(btStateReceiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED))
            btReceiverRegistered = true
        } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.getStringExtra(EXTRA_ACTION)
        if (action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val passedPeerId = intent?.getStringExtra(EXTRA_PEER_ID)
        currentPeerId = if (!passedPeerId.isNullOrBlank()) {
            passedPeerId.also { prefs.edit().putString(KEY_PEER_ID, it).apply() }
        } else {
            prefs.getString(KEY_PEER_ID, null) ?: currentPeerId
        }

        val url = intent?.getStringExtra(EXTRA_SUPABASE_URL)
        val key = intent?.getStringExtra(EXTRA_SUPABASE_KEY)
        if (!url.isNullOrBlank() || !key.isNullOrBlank()) {
            prefs.edit().apply {
                if (!url.isNullOrBlank()) putString(KEY_SUPABASE_URL, url)
                if (!key.isNullOrBlank()) putString(KEY_SUPABASE_KEY, key)
            }.apply()
        }

        currentIsOnline = if (intent?.hasExtra(EXTRA_IS_ONLINE) == true) {
            intent.getBooleanExtra(EXTRA_IS_ONLINE, checkSystemOnline())
        } else {
            checkSystemOnline()
        }

        if (intent?.hasExtra(EXTRA_PENDING_COUNT) == true) {
            uiPendingCount = intent.getIntExtra(EXTRA_PENDING_COUNT, 0)
        }

        startForegroundSafely(
            if (nativeQueueSize() > 0) "Carrying ${nativeQueueSize()} offline SOS packet(s)"
            else "Ready to forward nearby offline SOS alerts"
        )
        ensureGattAndAdvertising()
        if (currentIsOnline) {
            workerExecutor.execute { flushNativeQueueToSupabase() }
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        instance = null
        unregisterConnectivityWatcher()
        if (btReceiverRegistered) {
            try { unregisterReceiver(btStateReceiver) } catch (_: Exception) {}
            btReceiverRegistered = false
        }
        stopAdvAndGatt()
        workerExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun startForegroundSafely(contentText: String) {
        val notification = buildNotification(contentText)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val hasBtConnect = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
                    (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
                        checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED)
                val svcType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    if (hasBtConnect) {
                        // Use connectedDevice only when Bluetooth permissions are granted so
                        // BOOT_COMPLETED auto-start works on Android 15/16 without dataSync limits.
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
                    } else {
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    }
                } else {
                    0
                }
                if (svcType != 0) {
                    startForeground(NOTIF_ID, notification, svcType)
                } else {
                    startForeground(NOTIF_ID, notification)
                }
            } else {
                startForeground(NOTIF_ID, notification)
            }
        } catch (e: Exception) {
            android.util.Log.w("SorynthMeshSvc", "startForeground with type failed: ${e.message}")
            try {
                startForeground(NOTIF_ID, notification)
            } catch (e2: Exception) {
                android.util.Log.w("SorynthMeshSvc", "Fallback startForeground failed: ${e2.message}")
            }
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "SORYNTH Emergency Mesh Relay",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Keeps BLE emergency SOS forwarding active even when the app is closed."
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(text: String): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        val pendingIntent = if (launchIntent != null) {
            PendingIntent.getActivity(this, 0, launchIntent, pendingFlags)
        } else null

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        builder.setContentTitle("SORYNTH Mesh Active ($currentPeerId)")
            .setContentText(text)
            .setSmallIcon(applicationInfo.icon)
            .setOngoing(true)
        if (pendingIntent != null) {
            builder.setContentIntent(pendingIntent)
        }
        return builder.build()
    }

    private fun updateNotificationText(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            nm.notify(NOTIF_ID, buildNotification(text))
        } catch (_: Exception) {}
    }

    private fun registerConnectivityWatcher() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                val online = hasInternetCapability(caps)
                if (online != currentIsOnline) {
                    refreshAdvertisementState(online)
                }
                if (online) {
                    workerExecutor.execute { flushNativeQueueToSupabase() }
                }
            }

            override fun onLost(network: Network) {
                val online = checkSystemOnline()
                if (online != currentIsOnline) {
                    refreshAdvertisementState(online)
                }
            }
        }
        networkCallback = cb
        try {
            cm.registerDefaultNetworkCallback(cb)
        } catch (_: Exception) {}
    }

    private fun unregisterConnectivityWatcher() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = networkCallback ?: return
        try { cm.unregisterNetworkCallback(cb) } catch (_: Exception) {}
        networkCallback = null
    }

    private fun hasInternetCapability(caps: NetworkCapabilities?): Boolean {
        if (caps == null) return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun checkSystemOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        return try {
            val active = cm.activeNetwork ?: return false
            hasInternetCapability(cm.getNetworkCapabilities(active))
        } catch (_: Exception) {
            false
        }
    }

    private fun totalPendingCount(): Int = (uiPendingCount + nativeQueueSize()).coerceIn(0, 255)

    fun applyRuntimeState(peerId: String, isOnline: Boolean, dartPendingCount: Int? = null) {
        currentPeerId = peerId
        if (dartPendingCount != null) {
            uiPendingCount = dartPendingCount.coerceAtLeast(0)
        }
        refreshAdvertisementState(isOnline)
    }

    fun refreshAdvertisementState(isOnline: Boolean) {
        val effectivePending = totalPendingCount()
        val changed = (currentPeerId != lastAdvPeerId) ||
            (isOnline != lastAdvIsOnline) ||
            (effectivePending != lastAdvPendingCount)
        currentIsOnline = isOnline
        if (gattServer == null || !isAdvertising) {
            ensureGattAndAdvertising()
        } else if (changed) {
            restartAdvertisingOnly()
        }
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            isAdvertising = true
            advFallbackAttempted = false
        }

        override fun onStartFailure(errorCode: Int) {
            isAdvertising = false
            if (!advFallbackAttempted &&
                (errorCode == ADVERTISE_FAILED_DATA_TOO_LARGE || errorCode == ADVERTISE_FAILED_INTERNAL_ERROR)
            ) {
                advFallbackAttempted = true
                mainHandler.postDelayed({ startPrimaryOnlyAdvertisingFallback() }, 180L)
            }
        }
    }

    private val gattCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            val addr = device.address ?: return
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                connectedDevices[addr] = device
                notifyInFlight[addr] = false
                emitOrHandleLifecycle("connected", addr)
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                connectedDevices.remove(addr)
                subscribedAddresses.remove(addr)
                deviceMtu.remove(addr)
                preparedBuffers.remove(addr)
                notifyQueues.remove(addr)
                notifyInFlight.remove(addr)
                notifyWatchdogs.remove(addr)?.let { mainHandler.removeCallbacks(it) }
                headlessSessions.remove(addr)
                emitOrHandleLifecycle("disconnected", addr)
                restartAdvertisingOnly()
            }
        }

        override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
            val addr = device.address ?: return
            deviceMtu[addr] = mtu
        }

        override fun onNotificationSent(device: BluetoothDevice, status: Int) {
            val addr = device.address ?: return
            notifyWatchdogs.remove(addr)?.let { mainHandler.removeCallbacks(it) }
            notifyInFlight[addr] = false
            pumpNextNotification(addr)
        }

        override fun onCharacteristicReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            characteristic: BluetoothGattCharacteristic
        ) {
            try {
                if (characteristic.uuid == TX_CHAR_UUID) {
                    val info = "#PEER#$currentPeerId#${if (currentIsOnline) 1 else 0}#${totalPendingCount()}"
                    val bytes = info.toByteArray(StandardCharsets.UTF_8)
                    val slice = if (offset < bytes.size) bytes.copyOfRange(offset, bytes.size) else ByteArray(0)
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, slice)
                } else {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, offset, null)
                }
            } catch (_: SecurityException) {}
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            try {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
                }
            } catch (_: SecurityException) {}

            if (characteristic.uuid != RX_CHAR_UUID || value == null || value.isEmpty()) return
            val addr = device.address ?: ""
            connectedDevices[addr] = device

            if (preparedWrite) {
                val buf = preparedBuffers.getOrPut(addr) { ByteArrayOutputStream() }
                synchronized(buf) {
                    if (offset == 0) buf.reset()
                    buf.write(value)
                }
                return
            }

            dispatchIncomingPayload(addr, String(value, StandardCharsets.UTF_8))
        }

        override fun onExecuteWrite(device: BluetoothDevice, requestId: Int, execute: Boolean) {
            try {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            } catch (_: SecurityException) {}

            val addr = device.address ?: return
            val buf = preparedBuffers.remove(addr) ?: return
            if (!execute) return
            val bytes = synchronized(buf) { buf.toByteArray() }
            if (bytes.isNotEmpty()) {
                dispatchIncomingPayload(addr, String(bytes, StandardCharsets.UTF_8))
            }
        }

        override fun onDescriptorReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            descriptor: BluetoothGattDescriptor
        ) {
            try {
                val enabled = subscribedAddresses.contains(device.address)
                val data = if (enabled) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else byteArrayOf(0x00, 0x00)
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, data)
            } catch (_: SecurityException) {}
        }

        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?
        ) {
            val addr = device.address
            if (addr != null && descriptor.uuid == CCCD_UUID && value != null) {
                val enabled = value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ||
                    value.contentEquals(BluetoothGattDescriptor.ENABLE_INDICATION_VALUE)
                if (enabled) {
                    subscribedAddresses.add(addr)
                } else {
                    subscribedAddresses.remove(addr)
                }
            }
            try {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
                }
            } catch (_: SecurityException) {}
        }
    }

    private fun ensureGattAndAdvertising(): Boolean {
        val manager = getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return false
        val adapter = manager.adapter ?: return false
        if (!adapter.isEnabled) return false

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED ||
                checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) != PackageManager.PERMISSION_GRANTED
            ) {
                return false
            }
        }

        return try {
            if (gattServer == null) {
                val server = manager.openGattServer(this, gattCallback) ?: return false
                val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)

                val txChar = BluetoothGattCharacteristic(
                    TX_CHAR_UUID,
                    BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_READ,
                    BluetoothGattCharacteristic.PERMISSION_READ
                )
                val cccd = BluetoothGattDescriptor(
                    CCCD_UUID,
                    BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
                )
                txChar.addDescriptor(cccd)

                val rxChar = BluetoothGattCharacteristic(
                    RX_CHAR_UUID,
                    BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                    BluetoothGattCharacteristic.PERMISSION_WRITE
                )

                service.addCharacteristic(txChar)
                service.addCharacteristic(rxChar)
                server.addService(service)

                gattServer = server
                txCharacteristic = txChar
            }

            advertiser = adapter.bluetoothLeAdvertiser
            restartAdvertisingOnly()
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun buildAdvertiseSettings(): AdvertiseSettings = AdvertiseSettings.Builder()
        .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
        .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
        .setConnectable(true)
        .setTimeout(0)
        .build()

    private fun buildPrimaryAdvData(): AdvertiseData {
        val onlineByte: Byte = if (currentIsOnline) 1 else 0
        val pendingCount = totalPendingCount().toByte()
        val mfgData = byteArrayOf(0x50, 0x48, onlineByte, pendingCount)

        return AdvertiseData.Builder()
            .setIncludeDeviceName(false)
            .setIncludeTxPowerLevel(false)
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .addManufacturerData(MANUFACTURER_ID, mfgData)
            .build()
    }

    private fun startPrimaryOnlyAdvertisingFallback(): Boolean {
        val adv = advertiser ?: return false
        return try {
            try { adv.stopAdvertising(advertiseCallback) } catch (_: Exception) {}
            adv.startAdvertising(buildAdvertiseSettings(), buildPrimaryAdvData(), advertiseCallback)
            lastAdvPeerId = currentPeerId
            lastAdvIsOnline = currentIsOnline
            lastAdvPendingCount = totalPendingCount()
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun restartAdvertisingOnly(): Boolean {
        val adv = advertiser ?: return false
        return try {
            advFallbackAttempted = false
            try { adv.stopAdvertising(advertiseCallback) } catch (_: Exception) {}

            val scanRespTag = "SORYNTH-$currentPeerId".take(20).toByteArray(StandardCharsets.UTF_8)
            val scanResp = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .setIncludeTxPowerLevel(false)
                .addServiceData(ParcelUuid(SCAN_RESP_UUID), scanRespTag)
                .build()

            adv.startAdvertising(buildAdvertiseSettings(), buildPrimaryAdvData(), scanResp, advertiseCallback)
            lastAdvPeerId = currentPeerId
            lastAdvIsOnline = currentIsOnline
            lastAdvPendingCount = totalPendingCount()
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun closeGattServerOnly() {
        notifyWatchdogs.values.forEach { mainHandler.removeCallbacks(it) }
        notifyWatchdogs.clear()
        try { gattServer?.close() } catch (_: Exception) {}
        gattServer = null
        txCharacteristic = null
        connectedDevices.clear()
        subscribedAddresses.clear()
        notifyQueues.clear()
        notifyInFlight.clear()
        preparedBuffers.clear()
        lastAdvPendingCount = -1
    }

    private fun stopAdvAndGatt() {
        try { advertiser?.stopAdvertising(advertiseCallback) } catch (_: Exception) {}
        isAdvertising = false
        closeGattServerOnly()
    }

    fun sendNotification(deviceAddress: String?, payload: String): Boolean {
        val server = gattServer ?: return false
        if (txCharacteristic == null) return false
        val bytes = payload.toByteArray(StandardCharsets.UTF_8)
        val targetAddrs = if (!deviceAddress.isNullOrEmpty() && connectedDevices.containsKey(deviceAddress)) {
            listOf(deviceAddress)
        } else {
            connectedDevices.keys.toList()
        }
        if (targetAddrs.isEmpty()) return false

        var queuedAny = false
        for (addr in targetAddrs) {
            if (!connectedDevices.containsKey(addr)) continue
            val q = notifyQueues.getOrPut(addr) { ConcurrentLinkedQueue() }
            q.offer(bytes)
            queuedAny = true
            mainHandler.post { pumpNextNotification(addr) }
        }
        return queuedAny && server != null
    }

    @Suppress("DEPRECATION")
    private fun pumpNextNotification(addr: String) {
        val server = gattServer ?: return
        val txChar = txCharacteristic ?: return
        val dev = connectedDevices[addr] ?: return
        if (notifyInFlight[addr] == true) return

        val watchdog = Runnable {
            notifyInFlight[addr] = false
            pumpNextNotification(addr)
        }
        val q = notifyQueues[addr] ?: return
        val next = q.peek() ?: return
        notifyInFlight[addr] = true

        notifyWatchdogs[addr] = watchdog
        mainHandler.postDelayed(watchdog, 600L)

        val ok = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val rc = server.notifyCharacteristicChanged(dev, txChar, false, next)
                rc == BluetoothGatt.GATT_SUCCESS || rc == 0
            } else {
                txChar.value = next
                server.notifyCharacteristicChanged(dev, txChar, false)
            }
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            false
        }

        if (ok) {
            q.poll()
        } else {
            notifyWatchdogs.remove(addr)?.let { mainHandler.removeCallbacks(it) }
            notifyInFlight[addr] = false
            mainHandler.postDelayed({ pumpNextNotification(addr) }, 35L)
        }
    }

    private fun emitOrHandleLifecycle(type: String, addr: String) {
        val listener = uiEventListener
        if (listener != null) {
            mainHandler.post {
                listener.invoke(mapOf("type" to type, "address" to addr))
            }
        }
    }

    private fun dispatchIncomingPayload(addr: String, rawPayload: String) {
        val trimmed = rawPayload.trim()
        val listener = uiEventListener
        // Keep #RELAY_SYNC / #RELAY_ACK# synced with Dart's UI transit queue when UI is open,
        // while handling all incoming #SORYNTH# SOS chunks directly in the foreground service thread
        // so chunk ACKs return in < 5ms even if the receiver UI is paused, locked, or throttled.
        val isRelayPullControl = trimmed.equals("#RELAY_SYNC", ignoreCase = true) ||
            trimmed.startsWith("#RELAY_ACK#")
        if (listener != null && isRelayPullControl) {
            mainHandler.post {
                listener.invoke(
                    mapOf(
                        "type" to "write",
                        "address" to addr,
                        "mtu" to (deviceMtu[addr] ?: 23),
                        "payload" to rawPayload
                    )
                )
            }
            return
        }
        workerExecutor.execute {
            handleHeadlessFrame(addr, rawPayload)
        }
    }

    private fun calculateCrc16Ibm(bytes: ByteArray): Int {
        var crc = 0xFFFF
        for (b in bytes) {
            crc = crc xor (b.toInt() and 0xFF)
            for (j in 0 until 8) {
                crc = if ((crc and 0x0001) != 0) {
                    ((crc ushr 1) xor 0xA001) and 0xFFFF
                } else {
                    (crc ushr 1) and 0xFFFF
                }
            }
        }
        return crc and 0xFFFF
    }

    private fun formatCrcHex(crc: Int): String = "%04X".format(Locale.US, crc and 0xFFFF)

    private fun firstNonEmpty(obj: JSONObject, keys: List<String>, fallback: String = ""): String {
        for (k in keys) {
            val v = obj.optString(k, "").trim()
            if (v.isNotEmpty() && !v.equals("null", ignoreCase = true)) {
                return v
            }
        }
        return fallback
    }

    /**
     * Formats `#RELAY#<msgId>#<hops>#<pathCsv>#<json>` if within [maxNotifyBytes],
     * otherwise splits into CRC-16/IBM `#RPART#<msgId>#<seq>/<total>#<chunk>#<crc4>`
     * frames matching Dart's `RelayPartAssembler`.
     */
    private fun buildRelayPushFrames(
        msgId: String,
        hops: Int,
        pathCsv: String,
        payloadJson: String,
        maxNotifyBytes: Int
    ): List<String> {
        val safeMax = maxNotifyBytes.coerceIn(50, 180)
        val full = "#RELAY#$msgId#$hops#$pathCsv#$payloadJson"
        val rawBytes = full.toByteArray(StandardCharsets.UTF_8)
        if (rawBytes.size <= safeMax) {
            return listOf(full)
        }
        val headerOverhead = 20 + msgId.length
        val safeChunk = (safeMax - headerOverhead).coerceAtLeast(16)
        val chunks = ArrayList<String>()
        var offset = 0
        while (offset < rawBytes.size) {
            var end = minOf(offset + safeChunk, rawBytes.size)
            while (end < rawBytes.size && end > offset && (rawBytes[end].toInt() and 0xC0) == 0x80) {
                end--
            }
            if (end == offset) end = minOf(offset + safeChunk, rawBytes.size)
            chunks.add(String(rawBytes, offset, end - offset, StandardCharsets.UTF_8))
            offset = end
        }
        val total = chunks.size
        val frames = ArrayList<String>(total)
        for (i in 0 until total) {
            val seq = i + 1
            val crc = formatCrcHex(calculateCrc16Ibm(chunks[i].toByteArray(StandardCharsets.UTF_8)))
            frames.add("#RPART#$msgId#$seq/$total#${chunks[i]}#$crc")
        }
        return frames
    }

    private fun handleHeadlessFrame(peerAddress: String, rawFrame: String) {
        val frame = rawFrame.trim()
        if (frame.isEmpty() || frame == "#DISCONNECT#" || frame.startsWith("#LOC#")) return

        if (frame.equals("#RELAY_SYNC", ignoreCase = true)) {
            val items = readNativeQueueArray()
            if (items.length() == 0) {
                sendNotification(peerAddress, "#RELAY_EMPTY")
                return
            }
            val mtu = deviceMtu[peerAddress] ?: 23
            val maxNotifyBytes = if (mtu >= 63) (mtu - 3).coerceAtMost(180) else 180
            for (i in 0 until items.length()) {
                val obj = items.optJSONObject(i) ?: continue
                val id = firstNonEmpty(obj, listOf("id", "emergency_code", "emergency_id"))
                if (id.isEmpty()) continue
                val hops = obj.optInt("hops", 1)
                val path = firstNonEmpty(obj, listOf("relay_path_csv"), currentPeerId)
                val relayFrames = buildRelayPushFrames(id, hops, path, obj.toString(), maxNotifyBytes)
                for (rf in relayFrames) {
                    sendNotification(peerAddress, rf)
                    try { Thread.sleep(110) } catch (_: InterruptedException) {}
                }
            }
            return
        }

        if (frame.startsWith("#RELAY_ACK#")) {
            val parts = frame.split("#")
            if (parts.size >= 3 && parts[2].trim().isNotEmpty()) {
                val ackId = parts[2].trim()
                markNativeDelivered(ackId)
                removeFromNativeQueue(ackId)
                if (nativeQueueSize() == 0) {
                    sendNotification(peerAddress, "#RELAY_EMPTY")
                }
                refreshAdvertisementState(checkSystemOnline())
                notifyUiNativeSync(ackId, delivered = true)
            }
            return
        }

        if (frame.startsWith("{") && frame.endsWith("}")) {
            try {
                val obj = JSONObject(frame)
                val id = obj.optString("id", obj.optString("emergency_id", obj.optString("message_id", "")))
                if (id.isNotEmpty()) {
                    acceptHeadlessCompleteJson(peerAddress, id, obj)
                }
            } catch (_: Exception) {}
            return
        }

        if (!frame.startsWith("#SORYNTH#")) return
        val firstHash = frame.indexOf('#', 9)
        if (firstHash <= 9) return
        val msgId = frame.substring(9, firstHash)
        val secondHash = frame.indexOf('#', firstHash + 1)
        if (secondHash <= firstHash) return
        val seqTotal = frame.substring(firstHash + 1, secondHash)
        val slash = seqTotal.indexOf('/')
        if (slash <= 0) return
        val seq = seqTotal.substring(0, slash).toIntOrNull() ?: return
        val total = seqTotal.substring(slash + 1).toIntOrNull() ?: return
        val lastHash = frame.lastIndexOf('#')
        if (lastHash <= secondHash || msgId.isEmpty() || total !in 1..32 || seq !in 1..total) return

        val chunkData = frame.substring(secondHash + 1, lastHash)
        val crcHex = frame.substring(lastHash + 1).uppercase(Locale.US)
        val expectedHex = "%04X".format(calculateCrc16Ibm(chunkData.toByteArray(StandardCharsets.UTF_8)))
        if (crcHex != expectedHex) {
            sendNotification(peerAddress, "#ACK#$msgId#$seq#CRC_ERROR")
            return
        }

        if (isNativeDelivered(msgId)) {
            sendNotification(peerAddress, "#ACK#$msgId#$seq#OK")
            sendNotification(peerAddress, "#ACK#$msgId#BACKEND_DELIVERED#OK#$currentPeerId")
            return
        }

        val now = System.currentTimeMillis()
        val prev = headlessSessions[peerAddress]
        val session = if (prev == null || prev.msgId != msgId || prev.totalChunks != total || (now - prev.updatedAtMs) > 20_000L) {
            ChunkSession(msgId, total).also { headlessSessions[peerAddress] = it }
        } else {
            prev
        }
        session.updatedAtMs = now
        session.chunks[seq] = chunkData
        sendNotification(peerAddress, "#ACK#$msgId#$seq#OK")

        if (session.chunks.size >= session.totalChunks) {
            val sb = StringBuilder()
            for (i in 1..session.totalChunks) {
                val p = session.chunks[i] ?: return
                sb.append(p)
            }
            headlessSessions.remove(peerAddress)
            try {
                val obj = JSONObject(sb.toString().trim())
                acceptHeadlessCompleteJson(peerAddress, msgId, obj)
            } catch (_: Exception) {}
        }
    }

    private fun acceptHeadlessCompleteJson(peerAddress: String, msgId: String, obj: JSONObject) {
        if (isNativeDelivered(msgId)) {
            sendNotification(peerAddress, "#ACK#$msgId#BACKEND_DELIVERED#OK#$currentPeerId")
            return
        }

        val prevHops = obj.optInt("hops", 0)
        val nextHops = prevHops + 1
        obj.put("id", msgId)
        obj.put("hops", nextHops)

        val senderLat = obj.optDouble("lat", obj.optDouble("latitude", 0.0))
        val senderLng = obj.optDouble("lng", obj.optDouble("longitude", 0.0))
        if (Math.abs(senderLat) < 0.000001 && Math.abs(senderLng) < 0.000001) {
            val peerLoc = getRelayLastKnownLocation()
            if (peerLoc != null) {
                obj.put("lat", peerLoc.latitude)
                obj.put("lng", peerLoc.longitude)
                obj.put("acc", maxOf(peerLoc.accuracy.toInt(), 50))
            }
        }

        val pathList = ArrayList<String>()
        val existingPath = obj.opt("path")
        if (existingPath is JSONArray) {
            for (i in 0 until existingPath.length()) {
                val s = existingPath.optString(i, "").trim()
                if (s.isNotEmpty() && !pathList.contains(s)) pathList.add(s)
            }
        }
        if (!pathList.contains(currentPeerId)) pathList.add(currentPeerId)
        obj.put("path", JSONArray(pathList))
        obj.put("relay_path_csv", pathList.joinToString(","))

        sendNotification(peerAddress, "#ACK#$msgId#NODE1_RECEIVED#OK#$currentPeerId")

        val online = checkSystemOnline()
        if (online && postEmergencyToSupabase(msgId, obj, pathList, nextHops)) {
            markNativeDelivered(msgId)
            removeFromNativeQueue(msgId)
            sendNotification(peerAddress, "#ACK#$msgId#BACKEND_DELIVERED#OK#$currentPeerId#$nextHops")
            updateNotificationText("Relayed SOS $msgId to cloud")
            refreshAdvertisementState(true)
            notifyUiNativeSync(msgId, delivered = true)
            return
        }

        saveToNativeQueue(msgId, obj)
        sendNotification(peerAddress, "#ACK#$msgId#RELAY_STORED#OK#$currentPeerId#$nextHops")
        updateNotificationText("Carrying ${nativeQueueSize()} offline SOS packet(s)")
        refreshAdvertisementState(online)
        notifyUiNativeSync(msgId, delivered = false)
    }

    private fun notifyUiNativeSync(msgId: String, delivered: Boolean) {
        val listener = uiEventListener ?: return
        mainHandler.post {
            listener.invoke(
                mapOf(
                    "type" to "native_sync",
                    "emergencyId" to msgId,
                    "delivered" to delivered
                )
            )
        }
    }

    private fun getRelayLastKnownLocation(): Location? {
        val hasFine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val hasCoarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return null
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        var best: Location? = null
        for (provider in listOf(
            LocationManager.GPS_PROVIDER,
            LocationManager.NETWORK_PROVIDER,
            LocationManager.PASSIVE_PROVIDER
        )) {
            val loc = try { lm.getLastKnownLocation(provider) } catch (_: SecurityException) { null }
            if (loc != null && (Math.abs(loc.latitude) > 0.000001 || Math.abs(loc.longitude) > 0.000001)) {
                if (best == null || loc.time > best.time) {
                    best = loc
                }
            }
        }
        return best
    }

    private fun postEmergencyToSupabase(
        msgId: String,
        obj: JSONObject,
        pathList: List<String>,
        hopCount: Int
    ): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString(KEY_SUPABASE_URL, DEFAULT_SUPABASE_URL) ?: DEFAULT_SUPABASE_URL).trimEnd('/')
        val apiKey = prefs.getString(KEY_SUPABASE_KEY, DEFAULT_SUPABASE_KEY) ?: DEFAULT_SUPABASE_KEY

        return try {
            val body = JSONObject().apply {
                put("p_emergency_code", msgId)
                put("p_sender_name", firstNonEmpty(obj, listOf("n", "sender_name", "victim_name"), "Civilian"))
                val phoneVal = firstNonEmpty(obj, listOf("p", "sender_phone", "phone"))
                put("p_sender_phone", if (phoneVal.isNotEmpty()) phoneVal else JSONObject.NULL)
                put("p_emergency_type", firstNonEmpty(obj, listOf("t", "emergency_type"), "OTHER"))
                put("p_custom_message", firstNonEmpty(obj, listOf("m", "custom_message", "message"), "SOS Alert via Phone Mesh"))
                put("p_latitude", obj.optDouble("lat", obj.optDouble("latitude", 0.0)))
                put("p_longitude", obj.optDouble("lng", obj.optDouble("longitude", 0.0)))
                val accVal = obj.optDouble("acc", obj.optDouble("accuracy_meters", -1.0))
                put("p_accuracy_meters", if (accVal >= 0) accVal else JSONObject.NULL)
                put("p_communication_method", if (hopCount > 1) "LORA_RELAY" else "BLUETOOTH_LORA")
                put("p_hop_count", hopCount)
                put("p_relay_path", JSONArray(pathList))
            }

            val conn = (URL("$baseUrl/rest/v1/rpc/submit_sos_alert").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("apikey", apiKey)
                setRequestProperty("Authorization", "Bearer $apiKey")
            }
            conn.outputStream.use { os ->
                os.write(body.toString().toByteArray(StandardCharsets.UTF_8))
            }
            val code = conn.responseCode
            val respText = try {
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                stream?.bufferedReader()?.readText() ?: ""
            } catch (_: Exception) {
                ""
            } finally {
                conn.disconnect()
            }
            if (code !in 200..299) return false
            val parsed = JSONObject(respText)
            if (!parsed.optBoolean("success", false)) return false
            if (parsed.has("error") && !parsed.isNull("error")) return false
            val statusStr = parsed.optString("status", "").uppercase(Locale.US)
            statusStr != "FAILED" && statusStr != "ERROR" && statusStr != "CANCELLED"
        } catch (_: Exception) {
            false
        }
    }

    private fun flushNativeQueueToSupabase() {
        val arr = readNativeQueueArray()
        if (arr.length() == 0) return
        if (!checkSystemOnline()) return

        var uploadedAny = false
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val msgId = obj.optString("id", "")
            if (msgId.isEmpty() || isNativeDelivered(msgId)) {
                if (msgId.isNotEmpty()) removeFromNativeQueue(msgId)
                continue
            }
            val hops = maxOf(1, obj.optInt("hops", 1))
            val pathArr = obj.optJSONArray("path")
            val pathList = ArrayList<String>()
            if (pathArr != null) {
                for (j in 0 until pathArr.length()) {
                    val s = pathArr.optString(j, "").trim()
                    if (s.isNotEmpty()) pathList.add(s)
                }
            }
            if (postEmergencyToSupabase(msgId, obj, pathList, hops)) {
                markNativeDelivered(msgId)
                removeFromNativeQueue(msgId)
                notifyUiNativeSync(msgId, delivered = true)
                uploadedAny = true
            }
        }
        if (uploadedAny) {
            updateNotificationText(
                if (nativeQueueSize() > 0) "Carrying ${nativeQueueSize()} offline SOS packet(s)"
                else "Ready to forward nearby offline SOS alerts"
            )
            refreshAdvertisementState(checkSystemOnline())
        }
    }

    private fun readNativeQueueArray(): JSONArray {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        synchronized(PREFS_NAME) {
            val raw = prefs.getString(KEY_NATIVE_QUEUE, "[]") ?: "[]"
            return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
        }
    }

    private fun nativeQueueSize(): Int = readNativeQueueArray().length()

    private fun saveToNativeQueue(msgId: String, obj: JSONObject) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        synchronized(PREFS_NAME) {
            val arr = readNativeQueueArray()
            val updated = JSONArray()
            updated.put(obj)
            for (i in 0 until arr.length()) {
                if (updated.length() >= 32) break
                val existing = arr.optJSONObject(i) ?: continue
                if (!existing.optString("id", "").equals(msgId, ignoreCase = true)) {
                    updated.put(existing)
                }
            }
            prefs.edit().putString(KEY_NATIVE_QUEUE, updated.toString()).apply()
        }
    }

    private fun removeFromNativeQueue(msgId: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        synchronized(PREFS_NAME) {
            val arr = readNativeQueueArray()
            val updated = JSONArray()
            for (i in 0 until arr.length()) {
                val existing = arr.optJSONObject(i) ?: continue
                if (!existing.optString("id", "").equals(msgId, ignoreCase = true)) {
                    updated.put(existing)
                }
            }
            prefs.edit().putString(KEY_NATIVE_QUEUE, updated.toString()).apply()
        }
    }

    private fun isNativeDelivered(msgId: String): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        synchronized(PREFS_NAME) {
            val arr = try {
                JSONArray(prefs.getString(KEY_DELIVERED_IDS, "[]") ?: "[]")
            } catch (_: Exception) {
                JSONArray()
            }
            for (i in 0 until arr.length()) {
                if (arr.optString(i, "").equals(msgId, ignoreCase = true)) return true
            }
            return false
        }
    }

    private fun markNativeDelivered(msgId: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        synchronized(PREFS_NAME) {
            val arr = try {
                JSONArray(prefs.getString(KEY_DELIVERED_IDS, "[]") ?: "[]")
            } catch (_: Exception) {
                JSONArray()
            }
            val updated = JSONArray()
            updated.put(msgId)
            for (i in 0 until arr.length()) {
                if (updated.length() >= 64) break
                val s = arr.optString(i, "")
                if (s.isNotEmpty() && !s.equals(msgId, ignoreCase = true)) {
                    updated.put(s)
                }
            }
            prefs.edit().putString(KEY_DELIVERED_IDS, updated.toString()).apply()
        }
    }
}
