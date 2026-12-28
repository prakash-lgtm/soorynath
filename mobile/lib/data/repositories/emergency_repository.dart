import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../core/constants/app_constants.dart';
import '../models/emergency_model.dart';
import '../services/ble_mesh_peripheral_service.dart';
import '../services/bluetooth_service.dart';
import '../services/connectivity_service.dart';
import '../services/gps_service.dart';
import '../services/offline_storage_service.dart';
import '../services/supabase_service.dart';

class SosTransmissionStep {
  final int stepNumber;
  final String title;
  final String detail;
  final bool isCompleted;
  final bool isInProgress;
  final bool isFailed;

  const SosTransmissionStep({
    required this.stepNumber,
    required this.title,
    required this.detail,
    this.isCompleted = false,
    this.isInProgress = false,
    this.isFailed = false,
  });

  SosTransmissionStep copyWith({
    bool? isCompleted,
    bool? isInProgress,
    bool? isFailed,
    String? detail,
  }) {
    return SosTransmissionStep(
      stepNumber: stepNumber,
      title: title,
      detail: detail ?? this.detail,
      isCompleted: isCompleted ?? this.isCompleted,
      isInProgress: isInProgress ?? this.isInProgress,
      isFailed: isFailed ?? this.isFailed,
    );
  }
}

class EmergencyRepository {
  final SupabaseService _supabaseService;
  final BluetoothService _bluetoothService;
  final ConnectivityService _connectivityService;
  final OfflineStorageService _storageService;
  final GpsService? _gpsService;
  final BleMeshPeripheralService? _bleMeshPeripheral;
  final _emergencyUpdatesController =
      StreamController<EmergencyModel>.broadcast();
  final _relayBridgeController = StreamController<int>.broadcast();
  bool _isSyncing = false;
  bool _isRelaying = false;
  bool _meshBridgeEnabled = true;
  bool _userMeshRelayEnabled = true;
  bool _autoFailoverEnabled = true;
  int _dispatchEpoch = 0;
  DateTime? _lastRelayScanAt;
  final Map<String, DateTime> _bleRetryNextAt = {};
  final Map<String, int> _bleRetryAttempts = {};
  Timer? _relayBridgeTimer;

  int get relayTransitPendingCount =>
      _storageService.getRelayTransitQueue().length;
  String get localPeerNodeId => _storageService.getOrCreatePeerNodeId();

  Future<void> abortActiveDispatch() async {
    _dispatchEpoch++;
    await _bluetoothService.stopScan();
    await _bluetoothService.disconnect();
  }

  Stream<EmergencyModel> get emergencyUpdatesStream =>
      _emergencyUpdatesController.stream;
  Stream<int> get relayBridgeEventsStream => _relayBridgeController.stream;

  void setMeshBridgeEnabled(bool enabled) {
    _meshBridgeEnabled = enabled;
  }

  void setAutoFailoverEnabled(bool enabled) {
    _autoFailoverEnabled = enabled;
  }

  void setUserMeshRelayEnabled(bool enabled) {
    if (_userMeshRelayEnabled == enabled) return;
    _userMeshRelayEnabled = enabled;
    final peripheral = _bleMeshPeripheral;
    if (peripheral == null) return;
    if (!enabled) {
      unawaited(peripheral.stop());
    } else {
      unawaited(_startPeripheralIfSupported());
    }
  }

  Future<void> _markDeliveredEverywhere(String emergencyId) async {
    if (emergencyId.isEmpty) return;
    await _storageService.markEmergencyIdDelivered(emergencyId);
    final peripheral = _bleMeshPeripheral;
    if (peripheral != null) {
      await peripheral.markDeliveredInNative(emergencyId);
    }
  }

  void _notifyEmergencyUpdated(EmergencyModel updated) {
    if (!_emergencyUpdatesController.isClosed) {
      _emergencyUpdatesController.add(updated);
    }
  }

  EmergencyRepository({
    required SupabaseService supabaseService,
    required BluetoothService bluetoothService,
    required ConnectivityService connectivityService,
    required OfflineStorageService storageService,
    GpsService? gpsService,
    BleMeshPeripheralService? bleMeshPeripheral,
    bool enablePeriodicGatewayBridge = false,
  })  : _supabaseService = supabaseService,
        _bluetoothService = bluetoothService,
        _connectivityService = connectivityService,
        _storageService = storageService,
        _gpsService = gpsService,
        _bleMeshPeripheral = bleMeshPeripheral {
    // Sync and bridge nearby Gateway/Relay BLE alerts when internet becomes available.
    _connectivityService.onConnectivityChanged.listen((isOnline) {
      unawaited(_syncPeripheralAdvertisementState(isOnline));
      if (isOnline) {
        syncPendingEmergencies();
        unawaited(syncRelayTransitQueue());
        unawaited(_triggerMeshGatewayBridge());
      }
    });

    // Also check internet immediately when repository is created.
    unawaited(_syncPendingEmergenciesAtStartup());

    // Continuously run distributed outbox + mesh bridge in live app mode.
    // Keep interval >= 12s to stay well below Android's 5-scans-per-30s BLE throttle
    // so manual SOS scans are never silently dropped by the OS.
    if (enablePeriodicGatewayBridge) {
      unawaited(_startPeripheralIfSupported());
      _relayBridgeTimer = Timer.periodic(
        const Duration(seconds: 12),
        (_) => unawaited(_triggerMeshGatewayBridge()),
      );
    }
  }

  Future<void> _startPeripheralIfSupported() async {
    if (!_userMeshRelayEnabled) return;
    final peripheral = _bleMeshPeripheral;
    if (peripheral == null) return;
    final online = await _connectivityService.checkActualInternetReachability();
    await peripheral.start(
      isOnline: online,
      pendingCount: _storageService.getRelayTransitQueue().length,
      supabaseUrl: AppConstants.defaultSupabaseUrl,
      supabaseAnonKey: AppConstants.defaultSupabaseAnonKey,
    );
    await _drainNativeBackgroundQueue();
  }

  Future<void> drainNativeBackgroundQueue() => _drainNativeBackgroundQueue();

  Future<void> _drainNativeBackgroundQueue() async {
    final peripheral = _bleMeshPeripheral;
    if (peripheral == null) return;
    final nativeItems = await peripheral.drainNativeQueuedEmergencies();
    for (final item in nativeItems) {
      if (!_storageService.isEmergencyMarkedDelivered(item.emergencyId)) {
        await _storageService.saveRelayTransitItem(item);
      }
    }
  }

  Future<void> handleNativeMeshSync({
    required String emergencyId,
    required bool delivered,
  }) async {
    await _drainNativeBackgroundQueue();
    if (delivered && emergencyId.isNotEmpty) {
      await _storageService.markEmergencyIdDelivered(emergencyId);
      await _storageService.removeRelayTransitItem(emergencyId);
      final local = _storageService.getEmergencyById(emergencyId);
      if (local != null && !local.isServerConfirmed) {
        final synced = local.copyWith(
          status: EmergencyStatus.uploadedToServer,
          wasQueuedOffline: true,
        );
        await _storageService.saveEmergency(synced);
        if (_storageService.getActiveEmergencyId() == emergencyId) {
          await _storageService.clearActiveEmergency();
        }
        _notifyEmergencyUpdated(synced);
      }
      if (!_relayBridgeController.isClosed) {
        _relayBridgeController.add(1);
      }
    }
    final online = await _connectivityService.checkActualInternetReachability();
    await _syncPeripheralAdvertisementState(online);
  }

  Future<void> _syncPeripheralAdvertisementState(bool isOnline) async {
    final peripheral = _bleMeshPeripheral;
    if (peripheral == null) return;
    await peripheral.updateState(
      isOnline: isOnline,
      pendingCount: _storageService.getRelayTransitQueue().length,
    );
  }

  Future<void> _syncPendingEmergenciesAtStartup() async {
    await _drainNativeBackgroundQueue();
    final isOnline =
        await _connectivityService.checkActualInternetReachability();
    await _syncPeripheralAdvertisementState(isOnline);

    if (isOnline) {
      await syncPendingEmergencies();
      await syncRelayTransitQueue();
      unawaited(_triggerMeshGatewayBridge());
    }
  }

  /// Immediately scans for a nearby Node 2 Gateway (`SORYNTH-GW-`) and
  /// relays any queued `#RELAY#` alerts to Supabase, bypassing the background cooldown.
  Future<int> scanAndBridgeNearbyGatewayNow() async {
    if (!_meshBridgeEnabled || !_userMeshRelayEnabled || _isRelaying) return 0;
    if (!_canStartGatewayRelay) {
      return 0;
    }
    _isRelaying = true;
    _lastRelayScanAt = DateTime.now();
    try {
      final count = await relayNearbyGatewayAlerts();
      if (count > 0 && !_relayBridgeController.isClosed) {
        _relayBridgeController.add(count);
      }
      return count;
    } catch (e) {
      debugPrint('[EmergencyRepo] Manual Gateway BLE relay failed: $e');
      rethrow;
    } finally {
      _isRelaying = false;
    }
  }

  bool get _canStartGatewayRelay {
    final status = _bluetoothService.currentTelemetry.status;
    return status == BleConnectionStatus.disconnected ||
        status == BleConnectionStatus.failed;
  }

  Future<void> _triggerMeshGatewayBridge() async {
    if (!_meshBridgeEnabled || !_userMeshRelayEnabled || _isRelaying) return;
    if (!_canStartGatewayRelay) {
      return;
    }
    final now = DateTime.now();
    if (_lastRelayScanAt != null &&
        now.difference(_lastRelayScanAt!) < const Duration(seconds: 10)) {
      return;
    }
    _isRelaying = true;
    _lastRelayScanAt = now;
    try {
      await _drainNativeBackgroundQueue();
      final hasInternet =
          await _connectivityService.checkActualInternetReachability();
      await _syncPeripheralAdvertisementState(hasInternet);
      if (hasInternet) {
        await syncPendingEmergencies();
        final transitCount = await syncRelayTransitQueue();
        final blePulled = await relayNearbyGatewayAlerts();
        final total = transitCount + blePulled;
        if (total > 0 && !_relayBridgeController.isClosed) {
          _relayBridgeController.add(total);
        }
      } else {
        await forwardOfflineEmergenciesOverBle();
      }
    } catch (e) {
      debugPrint('[EmergencyRepo] Auto BLE mesh bridge skipped: $e');
    } finally {
      _isRelaying = false;
    }
  }

  /// Validates whether the Supabase response explicitly confirms delivery.
  ///
  /// Criteria for confirmed acknowledgement:
  /// 1. Response must be a [Map].
  /// 2. Must explicitly contain `success == true` (boolean true).
  /// 3. Must NOT contain error payloads or failure status indicators.
  /// 4. The mere presence of `emergency_id` or `emergency_code` is NEVER
  ///    accepted as proof of delivery without explicit `success == true`.
  static bool isServerAcknowledgementConfirmed(dynamic response) {
    if (response is! Map) return false;
    final map = Map<String, dynamic>.from(response);

    // 1. Explicit boolean confirmation
    if (map['success'] != true) {
      return false;
    }

    // 2. Reject error payloads even if success flag is malformed/inconsistent
    if (map.containsKey('error') && map['error'] != null) {
      return false;
    }

    // 3. Reject failure status indicators
    final status = map['status']?.toString().toUpperCase();
    if (status == 'FAILED' || status == 'ERROR' || status == 'CANCELLED') {
      return false;
    }

    return true;
  }

  /// Generates the accurate 6-stage telemetry steps for an emergency based on its current state and offline history.
  List<SosTransmissionStep> getPipelineSteps(EmergencyModel emergency) {
    final bool hasValidCoords = emergency.hasValidCoordinates;
    final String gpsDetail = hasValidCoords
        ? (emergency.accuracy != null
            ? 'Lat: ${emergency.latitude.toStringAsFixed(4)}, Lng: ${emergency.longitude.toStringAsFixed(4)} (${emergency.accuracyQualityLabel})'
            : 'Lat: ${emergency.latitude.toStringAsFixed(4)}, Lng: ${emergency.longitude.toStringAsFixed(4)} (Approximate)')
        : 'Location unavailable (No GPS satellite fix acquired)';

    if (emergency.isServerConfirmed) {
      if (emergency.wasQueuedOffline) {
        return [
          SosTransmissionStep(
            stepNumber: 1,
            title: 'Capturing GPS Fix',
            detail: gpsDetail,
            isCompleted: true,
          ),
          SosTransmissionStep(
            stepNumber: 2,
            title: 'Preparing Emergency Payload',
            detail:
                'ID: ${emergency.emergencyId} • Cached in local offline storage',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 3,
            title: 'Analyzing Network Connectivity',
            detail:
                'Internet connection available • Restored after initial offline queue',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 4,
            title: 'Internet Transmission',
            detail:
                'Internet transmission successful • Server acknowledgement received from SORYNTH Rescue Network',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 5,
            title: 'Hardware LoRa Failover',
            detail:
                'Offline queue resolved: Successfully uploaded via cloud uplink when internet returned',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 6,
            title: 'LoRa Mesh Relay Propagation',
            detail:
                'Server acknowledgement confirmed • Direct cloud uplink verified',
            isCompleted: true,
          ),
        ];
      } else {
        return [
          SosTransmissionStep(
            stepNumber: 1,
            title: 'Capturing GPS Fix',
            detail: gpsDetail,
            isCompleted: true,
          ),
          SosTransmissionStep(
            stepNumber: 2,
            title: 'Preparing Emergency Payload',
            detail:
                'ID: ${emergency.emergencyId} • Cached in local offline storage',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 3,
            title: 'Analyzing Network Connectivity',
            detail: 'Internet connection verified (Active)',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 4,
            title: 'Internet Transmission',
            detail:
                'SOS successfully registered on SORYNTH Rescue Network (Server Delivery Confirmed)',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 5,
            title: 'Hardware LoRa Failover',
            detail:
                'Standby • Direct cloud uplink active (Hardware failover not required)',
            isCompleted: true,
          ),
          const SosTransmissionStep(
            stepNumber: 6,
            title: 'LoRa Mesh Relay Propagation',
            detail: 'Standby • Direct cloud uplink active',
            isCompleted: true,
          ),
        ];
      }
    }

    if (emergency.status == EmergencyStatus.gatewayReceived ||
        emergency.status == EmergencyStatus.relayReceived ||
        emergency.status == EmergencyStatus.transmittingViaLora) {
      final isPhonePeerPath = emergency.relayPath.any((p) {
        final u = p.toUpperCase();
        return u.startsWith('PH_') || u.contains('SORYNTH-PEER');
      });
      return [
        SosTransmissionStep(
          stepNumber: 1,
          title: 'Capturing GPS Fix',
          detail: gpsDetail,
          isCompleted: true,
        ),
        SosTransmissionStep(
          stepNumber: 2,
          title: 'Preparing Emergency Payload',
          detail:
              'ID: ${emergency.emergencyId} • Cached in local offline storage',
          isCompleted: true,
        ),
        const SosTransmissionStep(
          stepNumber: 3,
          title: 'Analyzing Network Connectivity',
          detail: 'No cellular or Wi-Fi internet access detected',
          isCompleted: true,
        ),
        const SosTransmissionStep(
          stepNumber: 4,
          title: 'Internet Transmission',
          detail:
              'Skipped: Offline mode active (No cellular or Wi-Fi connectivity). Initiating offline BLE/LoRa failover.',
          isCompleted: false,
        ),
        SosTransmissionStep(
          stepNumber: 5,
          title: 'BLE / LoRa Failover',
          detail: isPhonePeerPath
              ? 'Connected to nearby SORYNTH BLE Relay Phone'
              : 'Connected to Physical SORYNTH ESP32 Node',
          isCompleted: true,
        ),
        SosTransmissionStep(
          stepNumber: 6,
          title: 'Mesh Relay Propagation',
          detail: emergency.status == EmergencyStatus.gatewayReceived
              ? 'Packet received by Gateway (${emergency.hopCount} hops verified)'
              : (isPhonePeerPath
                  ? 'Relayed via Bluetooth LE phone mesh (${emergency.hopCount} hops)'
                  : 'Relayed via LoRa mesh (${emergency.hopCount} hops)'),
          isCompleted: emergency.status == EmergencyStatus.gatewayReceived,
          isInProgress: emergency.status != EmergencyStatus.gatewayReceived,
        ),
      ];
    }

    return [
      SosTransmissionStep(
        stepNumber: 1,
        title: 'Capturing GPS Fix',
        detail: gpsDetail,
        isCompleted: true,
      ),
      SosTransmissionStep(
        stepNumber: 2,
        title: 'Preparing Emergency Payload',
        detail:
            'ID: ${emergency.emergencyId} • Cached in local offline storage',
        isCompleted: true,
      ),
      const SosTransmissionStep(
        stepNumber: 3,
        title: 'Analyzing Network Connectivity',
        detail: 'No cellular or Wi-Fi internet access detected',
        isCompleted: true,
      ),
      const SosTransmissionStep(
        stepNumber: 4,
        title: 'Internet Transmission',
        detail:
            'Skipped: Offline mode active (No cellular or Wi-Fi connectivity). Initiating offline LoRa failover.',
        isCompleted: false,
      ),
      const SosTransmissionStep(
        stepNumber: 5,
        title: 'Hardware LoRa Failover',
        detail:
            'No physical SORYNTH ESP32 connected via BLE. Alert queued locally (PENDING HARDWARE TRANSMISSION).',
        isFailed: true,
      ),
      const SosTransmissionStep(
        stepNumber: 6,
        title: 'LoRa Mesh Relay Propagation',
        detail:
            'LoRa transmission halted: Waiting for physical ESP32 hardware transceiver.',
        isFailed: true,
      ),
    ];
  }

  /// Master Emergency SOS Dispatch Engine
  Stream<List<SosTransmissionStep>> dispatchEmergency({
    required EmergencyModel emergency,
    required void Function(EmergencyModel updated) onEmergencyUpdated,
  }) async* {
    List<SosTransmissionStep> steps = [
      const SosTransmissionStep(
        stepNumber: 1,
        title: 'Capturing GPS Fix',
        detail: 'Locking coordinates from device GPS...',
        isInProgress: true,
      ),
      const SosTransmissionStep(
        stepNumber: 2,
        title: 'Preparing Emergency Payload',
        detail: 'Generating unique ID and compact packet...',
      ),
      const SosTransmissionStep(
        stepNumber: 3,
        title: 'Analyzing Network Connectivity',
        detail: 'Probing cellular / Wi-Fi internet access...',
      ),
      const SosTransmissionStep(
        stepNumber: 4,
        title: 'Internet Transmission',
        detail: 'Transmitting alert directly to SORYNTH Cloud...',
      ),
      const SosTransmissionStep(
        stepNumber: 5,
        title: 'BLE / LoRa Failover',
        detail: 'Scanning for nearby SORYNTH BLE phone or ESP32 node...',
      ),
      const SosTransmissionStep(
        stepNumber: 6,
        title: 'Mesh Relay Propagation',
        detail: 'Forwarding packet via BLE phone relay or 433MHz LoRa mesh...',
      ),
    ];

    yield steps;

    // STEP 1: Verify and actively lock GPS if caller hadn't finished acquiring coordinates
    EmergencyModel currentEmergency = emergency;
    final gpsService = _gpsService;
    if (!currentEmergency.hasValidCoordinates && gpsService != null) {
      try {
        final gpsRes = await gpsService
            .getCurrentLocation(timeout: const Duration(seconds: 6));
        if (gpsRes.isSuccess &&
            (gpsRes.latitude != 0.0 || gpsRes.longitude != 0.0)) {
          currentEmergency = currentEmergency.copyWith(
            latitude: gpsRes.latitude,
            longitude: gpsRes.longitude,
            accuracy: gpsRes.accuracy,
          );
        }
      } catch (_) {}
    } else {
      await Future.delayed(const Duration(milliseconds: 300));
    }

    final bool hasValidCoords = currentEmergency.hasValidCoordinates;
    final String gpsDetail = hasValidCoords
        ? (currentEmergency.accuracy != null
            ? 'Lat: ${currentEmergency.latitude.toStringAsFixed(4)}, Lng: ${currentEmergency.longitude.toStringAsFixed(4)} (${currentEmergency.accuracyQualityLabel})'
            : 'Lat: ${currentEmergency.latitude.toStringAsFixed(4)}, Lng: ${currentEmergency.longitude.toStringAsFixed(4)} (Approximate)')
        : 'Location unavailable (No GPS satellite fix acquired)';

    currentEmergency = currentEmergency.copyWith(
      status: EmergencyStatus.gpsLocked,
    );
    onEmergencyUpdated(currentEmergency);

    steps[0] = steps[0].copyWith(
      isCompleted: true,
      isInProgress: false,
      detail: gpsDetail,
    );
    steps[1] = steps[1].copyWith(isInProgress: true);
    yield steps;

    // STEP 2: Save to local storage (pending queue)
    await Future.delayed(const Duration(milliseconds: 400));
    currentEmergency = currentEmergency.copyWith(
      status: EmergencyStatus.queuedLocally,
      communicationMethod: CommunicationMethod.internet,
    );
    await _storageService.saveEmergency(currentEmergency);
    await _storageService.saveActiveEmergencyId(currentEmergency.emergencyId);
    onEmergencyUpdated(currentEmergency);

    steps[1] = steps[1].copyWith(
      isCompleted: true,
      isInProgress: false,
      detail: 'ID: ${emergency.emergencyId} • Cached in local offline storage',
    );
    steps[2] = steps[2].copyWith(isInProgress: true);
    yield steps;

    // STEP 3: Check Internet reachability
    final hasInternet =
        await _connectivityService.checkActualInternetReachability();
    steps[2] = steps[2].copyWith(
      isCompleted: true,
      isInProgress: false,
      detail: hasInternet
          ? 'Internet connection verified (Active)'
          : 'No cellular or Wi-Fi internet access detected',
    );

    // STEP 4: Internet Transmission Branch
    if (hasInternet) {
      if (_supabaseService.isConfigured) {
        steps[3] = steps[3].copyWith(isInProgress: true);
        yield steps;

        try {
          final res = await _supabaseService.submitSosAlert(currentEmergency);

          if (!isServerAcknowledgementConfirmed(res)) {
            throw Exception(
                'Server rejected or did not confirm delivery: $res');
          }

          currentEmergency = currentEmergency.copyWith(
            status: EmergencyStatus.uploadedToServer,
            communicationMethod: CommunicationMethod.internet,
          );

          await _storageService.saveEmergency(currentEmergency);
          await _storageService.clearActiveEmergency();
          _notifyEmergencyUpdated(currentEmergency);
          onEmergencyUpdated(currentEmergency);

          steps[3] = steps[3].copyWith(
            isCompleted: true,
            isInProgress: false,
            detail:
                'SOS successfully registered on SORYNTH Rescue Network (Server Delivery Confirmed)',
          );
          yield steps;
          // Successfully delivered online! Early return so we don't invoke LoRa unnecessarily
          return;
        } catch (e) {
          debugPrint(
              '[EmergencyRepo] Cloud submission failed: $e. Initiating offline LoRa failover.');
          steps[3] = steps[3].copyWith(
            isCompleted: false,
            isInProgress: false,
            isFailed: true,
            detail:
                'Cloud submission failed ($e). Initiating offline LoRa failover.',
          );
          yield steps;
        }
      } else {
        // Internet is active, but Supabase URL/Key is unconfigured
        steps[3] = steps[3].copyWith(
          isCompleted: false,
          isInProgress: false,
          detail:
              'Skipped: SORYNTH Supabase backend not configured. Initiating offline LoRa failover.',
        );
        yield steps;
      }
    } else {
      // Internet is not active
      steps[3] = steps[3].copyWith(
        isCompleted: false,
        isInProgress: false,
        detail:
            'Skipped: Offline mode active (No cellular or Wi-Fi connectivity). Initiating offline LoRa failover.',
      );
      yield steps;
    }

    // STEP 5: BLE Phone Relay / ESP32 LoRa Failover
    if (!_autoFailoverEnabled) {
      currentEmergency = currentEmergency.copyWith(
        status: EmergencyStatus.queuedLocally,
        wasQueuedOffline: true,
        communicationMethod: CommunicationMethod.internet,
      );
      await _storageService.saveEmergency(currentEmergency);
      onEmergencyUpdated(currentEmergency);

      steps[4] = steps[4].copyWith(
        isFailed: true,
        isInProgress: false,
        detail:
            'Auto BLE / LoRa fallback is disabled in Settings. Alert queued locally for upload when internet returns.',
      );
      steps[5] = steps[5].copyWith(
        isFailed: true,
        isInProgress: false,
        detail:
            'Mesh relay skipped: Enable Auto BLE / LoRa Fallback in Settings to relay offline.',
      );
      yield steps;
      return;
    }

    steps[4] = steps[4].copyWith(isInProgress: true);
    yield steps;

    currentEmergency = currentEmergency.copyWith(
      status: EmergencyStatus.connectingToEsp32,
    );
    await _storageService.saveEmergency(currentEmergency);
    onEmergencyUpdated(currentEmergency);

    // Ensure Bluetooth runtime permissions + adapter readiness (never silently fail Step 5)
    final bleForPerm = _bluetoothService;
    if (bleForPerm is FlutterBluePlusBluetoothService) {
      final hasBlePerms =
          await bleForPerm.ensureBleRuntimePermissions(prompt: true);
      if (!hasBlePerms) {
        currentEmergency = currentEmergency.copyWith(
          status: EmergencyStatus.queuedLocally,
          wasQueuedOffline: true,
          communicationMethod: CommunicationMethod.internet,
        );
        await _storageService.saveEmergency(currentEmergency);
        onEmergencyUpdated(currentEmergency);

        steps[4] = steps[4].copyWith(
          isFailed: true,
          isInProgress: false,
          detail:
              'Bluetooth (Nearby Devices) permission denied. Enable Nearby Devices in Settings to send BLE SOS.',
        );
        steps[5] = steps[5].copyWith(
          isFailed: true,
          isInProgress: false,
          detail:
              'LoRa transmission halted: Nearby Devices permission required for BLE.',
        );
        yield steps;
        return;
      }
    }

    // Check Bluetooth adapter state; prompt user to turn on Bluetooth once if off
    var isBleReady = await _bluetoothService.isBluetoothSupportedAndEnabled();
    if (!isBleReady && bleForPerm is FlutterBluePlusBluetoothService) {
      isBleReady = await bleForPerm.tryEnableBluetoothAdapter();
    }
    if (!isBleReady) {
      currentEmergency = currentEmergency.copyWith(
        status: EmergencyStatus.queuedLocally,
        wasQueuedOffline: true,
        communicationMethod: CommunicationMethod.internet,
      );
      await _storageService.saveEmergency(currentEmergency);
      onEmergencyUpdated(currentEmergency);

      steps[4] = steps[4].copyWith(
        isFailed: true,
        isInProgress: false,
        detail:
            'Bluetooth is turned off or not supported. Alert queued locally (Awaiting Hardware Connection).',
      );
      steps[5] = steps[5].copyWith(
        isFailed: true,
        isInProgress: false,
        detail:
            'LoRa transmission halted: No BLE connection to physical ESP32.',
      );
      yield steps;
      return;
    }

    // Check if physical ESP32 device is currently connected; wrap BLE pipeline in finally
    // so Node 1 always returns to advertising for repeat SOS alerts or aborts.
    // Increment dispatch epoch so an aborted or previous SOS's cleanup never tears
    // down a newer back-to-back SOS BLE session.
    final int myEpoch = ++_dispatchEpoch;
    final bool prevBridgeEnabled = _meshBridgeEnabled;
    _meshBridgeEnabled = false;
    try {
      await _bluetoothService.stopScan();
      if (bleForPerm is FlutterBluePlusBluetoothService) {
        await bleForPerm.abortBackgroundRelay();
      }
      // Wait up to 4s for an in-flight background relay loop to release the radio
      // (returns immediately when idle).
      for (int waitIdx = 0; waitIdx < 40 && _isRelaying; waitIdx++) {
        await Future.delayed(const Duration(milliseconds: 100));
      }
      if (_bluetoothService.currentTelemetry.status ==
              BleConnectionStatus.transmitting ||
          _bluetoothService.currentTelemetry.status ==
              BleConnectionStatus.connecting) {
        await _bluetoothService.disconnect();
        await Future.delayed(const Duration(milliseconds: 220));
      }
      if (myEpoch != _dispatchEpoch) return;

      final ble = _bluetoothService;
      if (ble is FlutterBluePlusBluetoothService) {
        ble.setExcludedPeerIdsForScan(currentEmergency.relayPath);
      }
      if (_bluetoothService.currentTelemetry.status !=
          BleConnectionStatus.connected) {
        // Scan up to 10s so ESP32 nodes finishing SF12 TX / re-advertising are caught reliably.
        await _bluetoothService.startScan(timeout: const Duration(seconds: 10));
      }
      if (myEpoch != _dispatchEpoch) return;

      if (_bluetoothService.currentTelemetry.status !=
          BleConnectionStatus.connected) {
        currentEmergency = currentEmergency.copyWith(
          status: EmergencyStatus.queuedLocally,
          wasQueuedOffline: true,
          communicationMethod: CommunicationMethod.internet,
        );
        await _storageService.saveEmergency(currentEmergency);
        onEmergencyUpdated(currentEmergency);

        steps[4] = steps[4].copyWith(
          isFailed: true,
          isInProgress: false,
          detail:
              'No physical SORYNTH ESP32 connected via BLE (or nearby SORYNTH relay phone). Alert queued locally (PENDING HARDWARE TRANSMISSION) and will auto-relay.',
        );
        steps[5] = steps[5].copyWith(
          isFailed: true,
          isInProgress: false,
          detail:
              'LoRa transmission halted: Waiting for physical ESP32 hardware transceiver or nearby SORYNTH BLE phone.',
        );
        yield steps;
        return;
      }

      final connectedName = _bluetoothService.currentTelemetry.deviceName ?? '';
      final upperConnected = connectedName.toUpperCase();
      final isPhonePeer = upperConnected.contains('PH_') ||
          upperConnected.contains('SORYNTH-PEER');
      final peerLabel = connectedName.isNotEmpty
          ? connectedName
          : (isPhonePeer ? 'SORYNTH Relay Phone' : 'ESP32');

      steps[4] = steps[4].copyWith(
        isCompleted: true,
        isInProgress: false,
        detail: isPhonePeer
            ? 'Connected to Nearby SORYNTH BLE Relay Phone ($peerLabel)'
            : 'Connected to Physical SORYNTH ESP32 Node ($peerLabel)',
      );

      steps[5] = steps[5].copyWith(isInProgress: true);
      yield steps;

      // STEP 6: BLE Phone Mesh / LoRa Radio & Mesh Relay Propagation
      currentEmergency = currentEmergency.copyWith(
        status: EmergencyStatus.transmittingViaLora,
      );
      await _storageService.saveEmergency(currentEmergency);
      onEmergencyUpdated(currentEmergency);

      final bleResult = await _bluetoothService.transmitEmergencyPacket(
        currentEmergency,
        onProgress: (progressMsg) {
          steps[5] = steps[5].copyWith(detail: progressMsg);
        },
      );
      if (myEpoch != _dispatchEpoch) return;

      if (bleResult.isSuccess) {
        // Real BLE connection and successful hardware/peer acknowledgement verified!
        // If hopCount > 1, mesh forwarding was confirmed (LORA_RELAY).
        // If hopCount <= 1, direct BLE/ESP32 transceiver ACK was confirmed (BLUETOOTH_LORA).
        final confirmedMethod =
            (bleResult.hopCount > 1 || bleResult.relayNodes.length > 1)
                ? CommunicationMethod.loraRelay
                : CommunicationMethod.bluetoothLora;

        currentEmergency = currentEmergency.copyWith(
          communicationMethod: confirmedMethod,
          status: bleResult.finalStatus,
          hopCount: bleResult.hopCount,
          relayPath: bleResult.relayNodes,
        );
        await _storageService.saveEmergency(currentEmergency);
        if (bleResult.finalStatus == EmergencyStatus.uploadedToServer) {
          await _storageService.clearActiveEmergency();
          await _markDeliveredEverywhere(currentEmergency.emergencyId);
          _notifyEmergencyUpdated(currentEmergency);
        }
        onEmergencyUpdated(currentEmergency);

        steps[5] = steps[5].copyWith(
          isCompleted: true,
          isInProgress: false,
          detail: '${bleResult.message} (${bleResult.hopCount} hops verified)',
        );
      } else {
        // Hardware transmission failed or packet sits in ESP32 DTN queue awaiting Gateway ACK.
        final isDtnQueuedOnNode =
            bleResult.finalStatus == EmergencyStatus.transmittingViaLora;
        currentEmergency = currentEmergency.copyWith(
          status: bleResult.finalStatus,
          wasQueuedOffline: true,
          communicationMethod: isDtnQueuedOnNode
              ? CommunicationMethod.bluetoothLora
              : CommunicationMethod.internet,
        );
        await _storageService.saveEmergency(currentEmergency);
        onEmergencyUpdated(currentEmergency);

        steps[5] = steps[5].copyWith(
          isFailed: true,
          isInProgress: false,
          detail: bleResult.message,
        );
      }

      yield steps;
    } finally {
      if (myEpoch == _dispatchEpoch) {
        await _bluetoothService.stopScan();
        await _bluetoothService.disconnect();
        _meshBridgeEnabled = prevBridgeEnabled;
        unawaited(_startPeripheralIfSupported());
      }
    }
  }

  /// Synchronize all cached/offline emergencies to Supabase when internet returns
  Future<void> syncPendingEmergencies() async {
    if (_isSyncing) {
      debugPrint(
        '[EmergencyRepo] Sync already running. Skipping duplicate call.',
      );
      return;
    }

    _isSyncing = true;

    try {
      final pending = _storageService.getPendingEmergencies();

      if (pending.isEmpty || !_supabaseService.isConfigured) {
        return;
      }

      debugPrint(
        '[EmergencyRepo] Auto-syncing ${pending.length} offline emergencies to Supabase...',
      );

      for (final em in pending) {
        // Prevent duplicate uploads during retries if status changed in storage
        final current = _storageService.getEmergencyById(em.emergencyId);
        if (current != null && current.isServerConfirmed) {
          continue;
        }

        try {
          // Transmission source integrity:
          // A pending offline emergency uploaded via restored internet is a direct cloud upload (INTERNET).
          // Only if genuine physical LoRa/ESP32 hardware transmission was previously confirmed
          // (status is gatewayReceived or relayReceived, and method is bluetoothLora or loraRelay)
          // should a hardware transmission source be reported.
          final bool hasConfirmedHardwareTransmission = (em.status ==
                      EmergencyStatus.gatewayReceived ||
                  em.status == EmergencyStatus.relayReceived) &&
              (em.communicationMethod == CommunicationMethod.bluetoothLora ||
                  em.communicationMethod == CommunicationMethod.loraRelay);

          final CommunicationMethod methodForUpload =
              hasConfirmedHardwareTransmission
                  ? em.communicationMethod
                  : CommunicationMethod.internet;

          final alertToUpload = em.copyWith(
            communicationMethod: methodForUpload,
            wasQueuedOffline: true,
          );

          final res = await _supabaseService.submitSosAlert(alertToUpload);

          // Only after server acknowledgement is explicitly confirmed:
          if (!isServerAcknowledgementConfirmed(res)) {
            debugPrint(
              '[EmergencyRepo] Server did not explicitly acknowledge emergency ${em.emergencyId} ($res). Preserving pending status.',
            );
            continue;
          }

          final latest =
              _storageService.getEmergencyById(em.emergencyId) ?? alertToUpload;
          final synced = latest.copyWith(
            status: EmergencyStatus.uploadedToServer,
            communicationMethod: methodForUpload,
            wasQueuedOffline: true,
          );

          await _storageService.saveEmergency(synced);
          await _markDeliveredEverywhere(em.emergencyId);
          if (_storageService.getActiveEmergencyId() == em.emergencyId) {
            await _storageService.clearActiveEmergency();
          }
          _notifyEmergencyUpdated(synced);
          debugPrint(
            '[EmergencyRepo] Emergency ${em.emergencyId} successfully synced to Supabase (UPLOADED_TO_SERVER, method: ${methodForUpload.code}).',
          );
        } catch (e) {
          debugPrint(
            '[EmergencyRepo] Sync failed for ${em.emergencyId}: $e',
          );
        }
      }
    } finally {
      _isSyncing = false;
    }
  }

  Future<void> cancelEmergency(String emergencyId) async {
    await _storageService.updateEmergencyStatus(
      emergencyId,
      EmergencyStatus.cancelled,
    );
    await _storageService.clearActiveEmergency();

    final cancelled = _storageService.getEmergencyById(emergencyId);
    if (cancelled != null) {
      _notifyEmergencyUpdated(cancelled);
    }

    if (await _connectivityService.checkActualInternetReachability() &&
        _supabaseService.isConfigured) {
      await _supabaseService.cancelEmergency(emergencyId);
    }
  }

  Future<void> ensureBleMeshActive() => _startPeripheralIfSupported();

  void dispose() {
    _relayBridgeTimer?.cancel();
    if (!_emergencyUpdatesController.isClosed) {
      _emergencyUpdatesController.close();
    }
    if (!_relayBridgeController.isClosed) {
      _relayBridgeController.close();
    }
  }

  Future<void> resolveEmergency(String emergencyId) async {
    await _storageService.updateEmergencyStatus(
      emergencyId,
      EmergencyStatus.resolved,
      resolvedAt: DateTime.now(),
    );
    if (_storageService.getActiveEmergencyId() == emergencyId) {
      await _storageService.clearActiveEmergency();
    }
    final resolved = _storageService.getEmergencyById(emergencyId);
    if (resolved != null) {
      _notifyEmergencyUpdated(resolved);
    }
  }

  /// Accepts an incoming SOS packet pushed from a nearby offline phone over BLE,
  /// deduplicating via the delivered ledger and uploading immediately if online or
  /// persisting to the relay transit queue if offline.
  Future<BleMeshInboundAck> handleInboundBleMeshEmergency(
    EmergencyModel packet,
  ) async {
    final peerId = localPeerNodeId;
    if (_storageService.isEmergencyMarkedDelivered(packet.emergencyId)) {
      return BleMeshInboundAck(
        backendDelivered: true,
        hops: packet.hopCount,
        peerId: peerId,
      );
    }

    final updatedPath = List<String>.from(packet.relayPath);
    if (!updatedPath.contains(peerId)) {
      updatedPath.add(peerId);
    }
    final hopCount = packet.hopCount > 0 ? packet.hopCount : updatedPath.length;
    var resolvedLat = packet.latitude;
    var resolvedLng = packet.longitude;
    var resolvedAcc = packet.accuracy;
    final gpsService = _gpsService;
    if (!packet.hasValidCoordinates && gpsService != null) {
      try {
        final peerGps = await gpsService.getCachedLastKnownGps();
        if (peerGps != null &&
            (peerGps.latitude != 0.0 || peerGps.longitude != 0.0)) {
          resolvedLat = peerGps.latitude;
          resolvedLng = peerGps.longitude;
          resolvedAcc = peerGps.accuracy < 50.0 ? 50.0 : peerGps.accuracy;
        }
      } catch (_) {}
    }

    final inbound = packet.copyWith(
      latitude: resolvedLat,
      longitude: resolvedLng,
      accuracy: resolvedAcc,
      hopCount: hopCount,
      relayPath: updatedPath,
      communicationMethod: hopCount > 1
          ? CommunicationMethod.loraRelay
          : CommunicationMethod.bluetoothLora,
      status: EmergencyStatus.relayReceived,
      wasQueuedOffline: true,
    );

    final hasInternet =
        await _connectivityService.checkActualInternetReachability();
    if (hasInternet && _supabaseService.isConfigured) {
      try {
        final res = await _supabaseService.submitSosAlert(inbound);
        if (isServerAcknowledgementConfirmed(res)) {
          await _markDeliveredEverywhere(inbound.emergencyId);
          await _updateLocalCopyAsDelivered(inbound);
          if (!_relayBridgeController.isClosed) {
            _relayBridgeController.add(1);
          }
          await _syncPeripheralAdvertisementState(true);
          return BleMeshInboundAck(
            backendDelivered: true,
            hops: hopCount,
            peerId: peerId,
          );
        }
      } catch (e) {
        debugPrint(
            '[EmergencyRepo] Inbound BLE direct upload failed, storing in DTN queue: $e');
      }
    }

    if (hopCount <= AppConstants.maxLoRaHops) {
      await _storageService.saveRelayTransitItem(inbound);
    }
    await _syncPeripheralAdvertisementState(false);
    return BleMeshInboundAck(
      backendDelivered: false,
      hops: hopCount,
      peerId: peerId,
    );
  }

  Future<void> _updateLocalCopyAsDelivered(EmergencyModel relayed) async {
    final localExisting = _storageService.getEmergencyById(relayed.emergencyId);
    if (localExisting != null && !localExisting.isServerConfirmed) {
      final synced = localExisting.copyWith(
        status: EmergencyStatus.uploadedToServer,
        communicationMethod: relayed.communicationMethod,
        hopCount: relayed.hopCount,
        relayPath: relayed.relayPath,
        wasQueuedOffline: true,
      );
      await _storageService.saveEmergency(synced);
      if (_storageService.getActiveEmergencyId() == relayed.emergencyId) {
        await _storageService.clearActiveEmergency();
      }
      _notifyEmergencyUpdated(synced);
    }
  }

  /// Uploads any phone-to-phone carried SOS alerts once internet returns.
  Future<int> syncRelayTransitQueue() async {
    final items = _storageService.getRelayTransitQueue();
    if (items.isEmpty || !_supabaseService.isConfigured) return 0;

    int uploaded = 0;
    for (final em in items) {
      if (_storageService.isEmergencyMarkedDelivered(em.emergencyId)) {
        await _storageService.removeRelayTransitItem(em.emergencyId);
        continue;
      }
      try {
        final res = await _supabaseService.submitSosAlert(em);
        if (isServerAcknowledgementConfirmed(res)) {
          uploaded++;
          await _markDeliveredEverywhere(em.emergencyId);
          await _storageService.removeRelayTransitItem(em.emergencyId);
          await _updateLocalCopyAsDelivered(em);
        }
      } catch (e) {
        debugPrint('[EmergencyRepo] Transit sync failed for ${em.emergencyId}: $e');
      }
    }
    if (uploaded > 0) {
      await _syncPeripheralAdvertisementState(true);
    }
    return uploaded;
  }

  /// Automatically retries pending local and carried SOS alerts over BLE when offline
  /// with exponential backoff and hop/loop bounds, transmitting back-to-back over one BLE session.
  Future<int> forwardOfflineEmergenciesOverBle() async {
    if (!_autoFailoverEnabled || _isSosPipelineActiveCheck) return 0;
    final bleDriver = _bluetoothService;
    if (bleDriver is FlutterBluePlusBluetoothService &&
        !(await bleDriver.ensureBleRuntimePermissions(prompt: false))) {
      return 0;
    }
    if (!(await _bluetoothService.isBluetoothSupportedAndEnabled())) return 0;
    final int epochAtStart = _dispatchEpoch;

    final now = DateTime.now();
    final localPending = _storageService
        .getPendingEmergencies()
        .where((e) =>
            !e.isServerConfirmed &&
            e.status != EmergencyStatus.gatewayReceived &&
            !_storageService.isEmergencyMarkedDelivered(e.emergencyId))
        .toList();
    final transitPending = _storageService
        .getRelayTransitQueue()
        .where((e) =>
            e.hopCount < AppConstants.maxLoRaHops &&
            !_storageService.isEmergencyMarkedDelivered(e.emergencyId))
        .toList();

    final candidates = <EmergencyModel>[
      ...localPending,
      ...transitPending.where(
          (t) => !localPending.any((l) => l.emergencyId == t.emergencyId)),
    ].where((item) {
      final nextAllowed = _bleRetryNextAt[item.emergencyId];
      return nextAllowed == null || !now.isBefore(nextAllowed);
    }).toList();

    if (candidates.isEmpty) return 0;

    int forwardedCount = 0;
    try {
      final ble = _bluetoothService;
      if (ble is FlutterBluePlusBluetoothService) {
        final mergedExcludes =
            candidates.expand((c) => c.relayPath).toSet().toList();
        ble.setExcludedPeerIdsForScan(mergedExcludes);
      }
      if (_bluetoothService.currentTelemetry.status !=
          BleConnectionStatus.connected) {
        await _bluetoothService.startScan(timeout: const Duration(seconds: 5));
      }
      if (_bluetoothService.currentTelemetry.status !=
          BleConnectionStatus.connected) {
        return 0; // No SORYNTH BLE device or phone nearby right now
      }

      for (int idx = 0; idx < candidates.length; idx++) {
        if (epochAtStart != _dispatchEpoch) break;
        final item = candidates[idx];
        final isTransitOnly =
            !localPending.any((l) => l.emergencyId == item.emergencyId);
        final attempts = (_bleRetryAttempts[item.emergencyId] ?? 0) + 1;
        _bleRetryAttempts[item.emergencyId] = attempts;
        final backoffSeconds =
            attempts == 1 ? 5 : (attempts == 2 ? 10 : 20);
        _bleRetryNextAt[item.emergencyId] =
            DateTime.now().add(Duration(seconds: backoffSeconds));

        try {
          if (_bluetoothService.currentTelemetry.status !=
              BleConnectionStatus.connected) {
            await _bluetoothService.startScan(
                timeout: const Duration(seconds: 5));
            if (_bluetoothService.currentTelemetry.status !=
                BleConnectionStatus.connected) {
              break;
            }
          }

          final result = await _bluetoothService.transmitEmergencyPacket(item);
          if (result.finalStatus == EmergencyStatus.uploadedToServer) {
            forwardedCount++;
            _bleRetryNextAt.remove(item.emergencyId);
            _bleRetryAttempts.remove(item.emergencyId);
            await _markDeliveredEverywhere(item.emergencyId);
            await _updateLocalCopyAsDelivered(
              item.copyWith(
                hopCount: result.hopCount,
                relayPath: result.relayNodes,
                communicationMethod: result.hopCount > 1
                    ? CommunicationMethod.loraRelay
                    : CommunicationMethod.bluetoothLora,
              ),
            );
          } else if (result.isSuccess) {
            forwardedCount++;
            _bleRetryNextAt.remove(item.emergencyId);
            _bleRetryAttempts.remove(item.emergencyId);
            final mergedPath =
                {...item.relayPath, ...result.relayNodes}.toList();
            if (isTransitOnly) {
              if (result.finalStatus == EmergencyStatus.gatewayReceived) {
                await _storageService.removeRelayTransitItem(item.emergencyId);
              } else {
                await _storageService.saveRelayTransitItem(
                  item.copyWith(
                    hopCount: result.hopCount,
                    relayPath: mergedPath,
                  ),
                );
              }
            } else {
              final updated = item.copyWith(
                status: result.finalStatus,
                hopCount: result.hopCount,
                relayPath: mergedPath,
                communicationMethod: result.hopCount > 1
                    ? CommunicationMethod.loraRelay
                    : CommunicationMethod.bluetoothLora,
                wasQueuedOffline: true,
              );
              await _storageService.saveEmergency(updated);
              onEmergencyUpdatedIfAny(updated);
            }
          }
          if (idx < candidates.length - 1) {
            await Future.delayed(const Duration(milliseconds: 350));
          }
        } catch (e) {
          debugPrint(
              '[EmergencyRepo] Offline BLE retry failed for ${item.emergencyId}: $e');
        }
      }
    } finally {
      if (epochAtStart == _dispatchEpoch) {
        await _bluetoothService.stopScan();
        await _bluetoothService.disconnect();
      }
    }
    return forwardedCount;
  }

  bool get _isSosPipelineActiveCheck {
    final s = _bluetoothService.currentTelemetry.status;
    return s == BleConnectionStatus.scanning ||
        s == BleConnectionStatus.connecting ||
        s == BleConnectionStatus.transmitting;
  }

  void onEmergencyUpdatedIfAny(EmergencyModel updated) {
    _notifyEmergencyUpdated(updated);
  }

  Future<int> relayNearbyGatewayAlerts() async {
    final ble = _bluetoothService;
    if (ble is! FlutterBluePlusBluetoothService) return 0;
    if (!(await ble.ensureBleRuntimePermissions(prompt: false))) return 0;
    if (!_supabaseService.isConfigured) return 0;
    final hasInternet =
        await _connectivityService.checkActualInternetReachability();
    if (!hasInternet) return 0;

    return ble.relayNearbyGatewayAlerts(
      onUploadRelayPacket: (pkt) async {
        try {
          if (_storageService.isEmergencyMarkedDelivered(pkt.messageId)) {
            return true; // Duplicate prevention: ACK sender without double upload
          }
          var bridgedEmergency = EmergencyModel.fromCompactMeshPayload(
            pkt.payload,
            fallbackId: pkt.messageId,
            hopCountOverride: pkt.hopCount,
            relayPathOverride: pkt.relayPath,
            status: EmergencyStatus.gatewayReceived,
          );
          final gpsService = _gpsService;
          if (!bridgedEmergency.hasValidCoordinates && gpsService != null) {
            try {
              final peerGps = await gpsService.getCachedLastKnownGps();
              if (peerGps != null &&
                  (peerGps.latitude != 0.0 || peerGps.longitude != 0.0)) {
                bridgedEmergency = bridgedEmergency.copyWith(
                  latitude: peerGps.latitude,
                  longitude: peerGps.longitude,
                  accuracy: peerGps.accuracy < 50.0 ? 50.0 : peerGps.accuracy,
                );
              }
            } catch (_) {}
          }
          final res = await _supabaseService.submitSosAlert(bridgedEmergency);
          final confirmed = isServerAcknowledgementConfirmed(res);
          if (confirmed) {
            await _markDeliveredEverywhere(pkt.messageId);
            await _updateLocalCopyAsDelivered(bridgedEmergency);
          }
          return confirmed;
        } catch (e) {
          debugPrint(
              '[EmergencyRepo] Failed to bridge #RELAY# ${pkt.messageId}: $e');
          return false;
        }
      },
    );
  }

  Future<void> clearActiveEmergency() => _storageService.clearActiveEmergency();
  Future<void> saveActiveEmergencyId(String id) =>
      _storageService.saveActiveEmergencyId(id);

  List<EmergencyModel> getAllEmergencies() =>
      _storageService.getAllEmergencies();
  EmergencyModel? getEmergency(String id) =>
      _storageService.getEmergencyById(id);
  String? getActiveEmergencyId() => _storageService.getActiveEmergencyId();
}
