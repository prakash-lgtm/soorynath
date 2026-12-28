import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter_blue_plus/flutter_blue_plus.dart' as fbp;
import 'package:permission_handler/permission_handler.dart';
import '../../core/constants/app_constants.dart';
import '../models/emergency_model.dart';
import 'gps_service.dart';

enum BleConnectionStatus {
  disconnected,
  scanning,
  connecting,
  connected,
  transmitting,
  failed,
}

class BleTelemetry {
  final BleConnectionStatus status;
  final String? deviceName;
  final String? deviceId;
  final int rssi; // Signal strength dBm
  final int currentHops;
  final bool isSimulated;
  final String? lastMessage;

  const BleTelemetry({
    required this.status,
    this.deviceName,
    this.deviceId,
    this.rssi = -100,
    this.currentHops = 0,
    required this.isSimulated,
    this.lastMessage,
  });

  BleTelemetry copyWith({
    BleConnectionStatus? status,
    String? deviceName,
    String? deviceId,
    int? rssi,
    int? currentHops,
    bool? isSimulated,
    String? lastMessage,
  }) {
    return BleTelemetry(
      status: status ?? this.status,
      deviceName: deviceName ?? this.deviceName,
      deviceId: deviceId ?? this.deviceId,
      rssi: rssi ?? this.rssi,
      currentHops: currentHops ?? this.currentHops,
      isSimulated: isSimulated ?? this.isSimulated,
      lastMessage: lastMessage ?? this.lastMessage,
    );
  }
}

class BleTransmissionResult {
  final bool isSuccess;
  final String emergencyId;
  final EmergencyStatus finalStatus;
  final int hopCount;
  final List<String> relayNodes;
  final bool isSimulated;
  final String message;
  final int? rssi;

  const BleTransmissionResult({
    required this.isSuccess,
    required this.emergencyId,
    required this.finalStatus,
    this.hopCount = 0,
    this.relayNodes = const [],
    required this.isSimulated,
    required this.message,
    this.rssi,
  });
}

/// Parsed BLE ACK event emitted by ESP32 Node 1 / Gateway firmware.
class BleAckEvent {
  final String messageId;
  final String stage;
  final String status;
  final int? chunkSeq;
  final String? nodeId;
  final int? hopCount;
  final int? rssi;

  const BleAckEvent({
    required this.messageId,
    required this.stage,
    required this.status,
    this.chunkSeq,
    this.nodeId,
    this.hopCount,
    this.rssi,
  });

  bool get isChunkAck => chunkSeq != null && status.toUpperCase() == 'OK';
  bool get isCrcError =>
      chunkSeq != null && status.toUpperCase() == 'CRC_ERROR';
  bool get isNode1Received => stage == 'NODE1_RECEIVED' && status == 'OK';
  bool get isLoraSent => stage == 'LORA_SENT' && status == 'OK';
  bool get isNode2Confirmed => stage == 'NODE2_CONFIRMED' && status == 'OK';
  bool get isRelayStored => stage == 'RELAY_STORED' && status == 'OK';
  bool get isBackendDelivered => stage == 'BACKEND_DELIVERED' && status == 'OK';
}

enum SorynthPeerType {
  onlinePhoneGateway,
  node1Sender,
  gatewayNode,
  relayNode,
  offlinePhoneRelay,
  unknown,
}

class SorynthDiscoveredPeer {
  final SorynthPeerType type;
  final String peerId;
  final int priorityRank; // lower is better
  final int pendingCount;

  const SorynthDiscoveredPeer({
    required this.type,
    required this.peerId,
    required this.priorityRank,
    this.pendingCount = 0,
  });

  bool get isReachableForSosForward => type != SorynthPeerType.unknown;
}

/// Parsed `#RELAY#` frame pushed from a Gateway or Relay ESP32 to a Relay Phone.
class BleRelayPacket {
  final String messageId;
  final int hopCount;
  final List<String> relayPath;
  final Map<String, dynamic> payload;

  const BleRelayPacket({
    required this.messageId,
    required this.hopCount,
    required this.relayPath,
    required this.payload,
  });
}

/// Pure-Dart framing, CRC-16/IBM, and ACK parser matching SORYNTH ESP32 firmware.
class SorynthBleProtocol {
  SorynthBleProtocol._();

  /// Standard CRC-16/IBM (reflected polynomial 0xA001, init 0xFFFF).
  /// Matches `calculateCrc16()` in `sorynth_node1_sender.ino`.
  static int calculateCrc16Ibm(List<int> data) {
    int crc = 0xFFFF;
    for (final b in data) {
      crc ^= (b & 0xFF);
      for (int j = 0; j < 8; j++) {
        if ((crc & 0x0001) != 0) {
          crc = ((crc >> 1) ^ 0xA001) & 0xFFFF;
        } else {
          crc = (crc >> 1) & 0xFFFF;
        }
      }
    }
    return crc;
  }

  static String formatCrcHex(int crc) {
    return (crc & 0xFFFF).toRadixString(16).toUpperCase().padLeft(4, '0');
  }

  /// Splits UTF-8 JSON into `#SORYNTH#<msgId>#<seq>/<total>#<chunk>#<crc4>` frames.
  static List<String> buildChunkFrames(
    String messageId,
    String jsonPayload, {
    int maxChunkBytes = 80,
  }) {
    final safeChunkBytes = max(16, maxChunkBytes);
    final rawBytes = utf8.encode(jsonPayload);
    final List<String> chunks = [];

    int offset = 0;
    while (offset < rawBytes.length) {
      int end = min(offset + safeChunkBytes, rawBytes.length);
      // Avoid splitting mid multi-byte UTF-8 sequence (continuation bytes 10xxxxxx)
      while (end < rawBytes.length &&
          end > offset &&
          (rawBytes[end] & 0xC0) == 0x80) {
        end--;
      }
      if (end == offset) {
        end = min(offset + safeChunkBytes, rawBytes.length);
      }
      chunks.add(
          utf8.decode(rawBytes.sublist(offset, end), allowMalformed: true));
      offset = end;
    }

    if (chunks.isEmpty) {
      chunks.add('{}');
    }

    final total = chunks.length;
    final frames = <String>[];
    for (int i = 0; i < total; i++) {
      final seq = i + 1;
      final chunk = chunks[i];
      final crc = calculateCrc16Ibm(utf8.encode(chunk));
      frames.add('#SORYNTH#$messageId#$seq/$total#$chunk#${formatCrcHex(crc)}');
    }
    return frames;
  }

  /// Builds `#LOC#<lat>#<lng>#<acc>` frame to keep Node 1 cached GPS fresh.
  static String buildLocationSyncFrame(
      double lat, double lng, double? accuracy) {
    final accRounded = (accuracy ?? 0).round();
    return '#LOC#${lat.toStringAsFixed(6)}#${lng.toStringAsFixed(6)}#$accRounded';
  }

  /// Parses either firmware text `#ACK#...` frames or legacy JSON LORA_ACK payloads.
  static BleAckEvent? parseAckMessage(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return null;

    if (trimmed.startsWith('#ACK#')) {
      final parts = trimmed.split('#');
      // ['', 'ACK', msgId, stage, status, ...optional: nodeId, hops, rssi]
      if (parts.length < 5) return null;
      final msgId = parts[2];
      final stage = parts[3];
      final status = parts[4];
      final seq = int.tryParse(stage);
      final nodeId = parts.length > 5 && parts[5].isNotEmpty ? parts[5] : null;
      final hopCount = parts.length > 6 ? int.tryParse(parts[6]) : null;
      final rssi = parts.length > 7 ? int.tryParse(parts[7]) : null;

      return BleAckEvent(
        messageId: msgId,
        stage: stage,
        status: status,
        chunkSeq: seq,
        nodeId: nodeId,
        hopCount: hopCount,
        rssi: rssi,
      );
    }

    if (trimmed.startsWith('{')) {
      try {
        final json = jsonDecode(trimmed);
        if (json is Map<String, dynamic>) {
          final event = json['event']?.toString() ?? 'LORA_ACK';
          final msgId = (json['emergency_id'] ?? json['id'] ?? '').toString();
          final gatewayReached = json['gateway_reached'] == true;
          final statusStr = json['status']?.toString().toUpperCase() ?? '';
          final stage = (gatewayReached || statusStr == 'DELIVERED')
              ? 'BACKEND_DELIVERED'
              : (event == 'LORA_ACK' ? 'NODE2_CONFIRMED' : event);

          return BleAckEvent(
            messageId: msgId,
            stage: stage,
            status: 'OK',
            nodeId: json['node_id']?.toString(),
            hopCount: (json['hop_count'] as num?)?.toInt() ?? 1,
            rssi: (json['rssi'] as num?)?.toInt(),
          );
        }
      } catch (_) {}
    }

    return null;
  }

  /// Parses `#RELAY#<msgId>#<hops>#<pathCsv>#<json>` (or 3-field `#RELAY#<msgId>#<json>`).
  static BleRelayPacket? parseRelayPush(String raw) {
    final trimmed = raw.trim();
    if (!trimmed.startsWith('#RELAY#')) return null;

    final jsonStart = trimmed.indexOf('{');
    if (jsonStart < 0) return null;

    final header = trimmed.substring(7, jsonStart); // after '#RELAY#'
    final headerParts = header.split('#').where((p) => p.isNotEmpty).toList();
    if (headerParts.isEmpty) return null;

    final msgId = headerParts[0];
    final hops =
        headerParts.length >= 2 ? (int.tryParse(headerParts[1]) ?? 1) : 1;
    final path = headerParts.length >= 3
        ? headerParts[2]
            .split(',')
            .map((e) => e.trim())
            .where((e) => e.isNotEmpty)
            .toList()
        : <String>[];

    try {
      final jsonStr = trimmed.substring(jsonStart);
      final parsed = jsonDecode(jsonStr);
      if (parsed is Map<String, dynamic>) {
        return BleRelayPacket(
          messageId: msgId,
          hopCount: hops,
          relayPath: path,
          payload: parsed,
        );
      }
    } catch (_) {}

    return null;
  }

  /// Formats `#RELAY#<msgId>#<hops>#<pathCsv>#<json>` if within [maxNotifyBytes],
  /// otherwise splits into CRC-16/IBM `#RPART#<msgId>#<seq>/<total>#<chunk>#<crc4>` frames.
  static List<String> buildRelayPushFrames({
    required String emergencyId,
    required int hopCount,
    required List<String> relayPath,
    required String payloadJson,
    int maxNotifyBytes = 180,
  }) {
    final full =
        '#RELAY#$emergencyId#$hopCount#${relayPath.join(',')}#$payloadJson';
    if (utf8.encode(full).length <= maxNotifyBytes) {
      return [full];
    }
    final safeChunk = max(24, maxNotifyBytes - 34);
    final rawBytes = utf8.encode(full);
    final chunks = <String>[];
    int offset = 0;
    while (offset < rawBytes.length) {
      int end = min(offset + safeChunk, rawBytes.length);
      while (end < rawBytes.length &&
          end > offset &&
          (rawBytes[end] & 0xC0) == 0x80) {
        end--;
      }
      if (end == offset) end = min(offset + safeChunk, rawBytes.length);
      chunks.add(utf8.decode(rawBytes.sublist(offset, end), allowMalformed: true));
      offset = end;
    }
    final total = chunks.length;
    final frames = <String>[];
    for (int i = 0; i < total; i++) {
      final seq = i + 1;
      final crc = formatCrcHex(calculateCrc16Ibm(utf8.encode(chunks[i])));
      frames.add('#RPART#$emergencyId#$seq/$total#${chunks[i]}#$crc');
    }
    return frames;
  }
}

/// Reassembles multi-part `#RPART#` relay pushes or passes single `#RELAY#` frames through.
class RelayPartAssembler {
  final Map<String, Map<int, String>> _parts = {};
  final Map<String, int> _totals = {};

  BleRelayPacket? acceptFrame(String raw) {
    final trimmed = raw.trim();
    if (trimmed.startsWith('#RELAY#')) {
      return SorynthBleProtocol.parseRelayPush(trimmed);
    }
    if (!trimmed.startsWith('#RPART#')) return null;

    final h1 = trimmed.indexOf('#', 7);
    if (h1 <= 7) return null;
    final msgId = trimmed.substring(7, h1);

    final h2 = trimmed.indexOf('#', h1 + 1);
    if (h2 <= h1) return null;
    final seqTotal = trimmed.substring(h1 + 1, h2);
    final slash = seqTotal.indexOf('/');
    if (slash <= 0) return null;
    final seq = int.tryParse(seqTotal.substring(0, slash));
    final total = int.tryParse(seqTotal.substring(slash + 1));

    final lastHash = trimmed.lastIndexOf('#');
    if (lastHash <= h2 || seq == null || total == null) return null;

    final chunk = trimmed.substring(h2 + 1, lastHash);
    final crcHex = trimmed.substring(lastHash + 1).toUpperCase();
    final calc = SorynthBleProtocol.formatCrcHex(
        SorynthBleProtocol.calculateCrc16Ibm(utf8.encode(chunk)));
    if (calc != crcHex || total < 1 || total > 32 || seq < 1 || seq > total) {
      return null;
    }

    _totals[msgId] = total;
    final map = _parts.putIfAbsent(msgId, () => <int, String>{});
    map[seq] = chunk;
    if (map.length < total) return null;

    final combined = StringBuffer();
    for (int i = 1; i <= total; i++) {
      final p = map[i];
      if (p == null) return null;
      combined.write(p);
    }
    _parts.remove(msgId);
    _totals.remove(msgId);
    return SorynthBleProtocol.parseRelayPush(combined.toString());
  }
}

abstract class BluetoothService {
  BleTelemetry get currentTelemetry;
  Stream<BleTelemetry> get telemetryStream;
  bool get isSimulated;
  String get modeLabel;

  Future<bool> isBluetoothSupportedAndEnabled();
  Future<void> startScan({Duration timeout = const Duration(seconds: 6)});
  Future<void> stopScan();
  Future<bool> connectToNode(String deviceId);
  Future<void> disconnect();

  /// Send emergency message over BLE to ESP32 transceiver
  Future<BleTransmissionResult> transmitEmergencyPacket(
    EmergencyModel emergency, {
    void Function(String progressStep)? onProgress,
  });

  void dispose();
}

/// ============================================================================
/// REAL HARDWARE MODE: PRODUCTION FLUTTER_BLUE_PLUS HARDWARE BLE SERVICE
/// Designed for physical ESP32 + LoRa hardware transceivers.
/// Strictly enforces the rule: NO FAKE SUCCESS. If no physical ESP32 is
/// connected, it returns QUEUED_LOCALLY and never claims delivery!
/// ============================================================================
class FlutterBluePlusBluetoothService implements BluetoothService {
  final _telemetryController = StreamController<BleTelemetry>.broadcast();
  BleTelemetry _telemetry = const BleTelemetry(
    status: BleConnectionStatus.disconnected,
    isSimulated: false,
    lastMessage: 'Hardware BLE Driver Initialized (Awaiting Physical Device)',
  );

  fbp.BluetoothDevice? _connectedDevice;
  fbp.BluetoothDevice? _activeRelayGatewayDevice;
  fbp.BluetoothCharacteristic? _txCharacteristic;
  fbp.BluetoothCharacteristic? _rxCharacteristic;
  StreamSubscription? _scanSubscription;
  StreamSubscription<fbp.BluetoothConnectionState>? _connStateSubscription;
  bool _isConnecting = false;
  bool _isSosPipelineActive = false;
  String? _lastNode1DeviceId;
  Completer<BleTransmissionResult>? _activeMeshCompleter;
  Completer<void>? _activeRelayDoneCompleter;
  Set<String> _excludedPeerIdsForScan = const {};
  SorynthPeerType _connectedPeerType = SorynthPeerType.unknown;

  /// Preempts an active background `#RELAY_SYNC` connection so an urgent manual
  /// SOS dispatch can immediately acquire the single BLE link on an ESP32 node.
  Future<void> abortBackgroundRelay() async {
    _isSosPipelineActive = true;
    final done = _activeRelayDoneCompleter;
    if (done != null && !done.isCompleted) {
      done.complete();
    }
    final gwDev = _activeRelayGatewayDevice;
    _activeRelayGatewayDevice = null;
    if (gwDev != null) {
      try {
        await gwDev.disconnect().timeout(const Duration(seconds: 2));
      } catch (_) {}
    }
  }

  void setExcludedPeerIdsForScan(Iterable<String> ids) {
    _excludedPeerIdsForScan =
        ids.map((e) => e.trim().toUpperCase()).where((e) => e.isNotEmpty).toSet();
  }

  @override
  bool get isSimulated => false;

  @override
  String get modeLabel => 'REAL HARDWARE MODE';

  @override
  BleTelemetry get currentTelemetry => _telemetry;

  @override
  Stream<BleTelemetry> get telemetryStream => _telemetryController.stream;

  void _updateTelemetry(BleTelemetry updated) {
    _telemetry = updated;
    if (!_telemetryController.isClosed) {
      _telemetryController.add(_telemetry);
    }
  }

  static bool isVictimSenderNodeName(String name) {
    final upper = name.toUpperCase();
    if (upper.isEmpty) return false;
    // Never connect victim SOS pipeline to Gateway or Relay nodes as primary sender
    if (upper.contains('GATEWAY') ||
        upper.startsWith(AppConstants.esp32GatewayPrefix)) {
      return false;
    }
    if (upper.startsWith(AppConstants.esp32RelayPrefix)) {
      return false;
    }
    return upper.contains(AppConstants.esp32Node1Prefix) ||
        upper.contains(AppConstants.esp32DevicePrefix);
  }

  static const int gatewayManufacturerId = 0xFFFF;
  static const List<int> gatewayManufacturerTag = [0x47, 0x57]; // "GW"
  static const List<int> phonePeerManufacturerTag = [0x50, 0x48]; // "PH"

  static bool isRelayBridgeNodeName(String name) {
    final upper = name.toUpperCase();
    return upper.contains('GATEWAY') ||
        upper.contains('SORYNTH-GW') ||
        upper.startsWith('SORY-GW') ||
        upper.startsWith(AppConstants.esp32GatewayPrefix) ||
        upper.startsWith(AppConstants.esp32RelayPrefix);
  }

  /// Extracts a phone peer identifier (`PH_XXXX`) from Scan Response ServiceData or names.
  static String? extractPhonePeerId({
    String advertisedName = '',
    String platformName = '',
    Map<String, List<int>> serviceDataByUuid = const {},
  }) {
    for (final bytes in serviceDataByUuid.values) {
      try {
        final decoded = utf8.decode(bytes, allowMalformed: true).trim();
        final idx = decoded.toUpperCase().indexOf('PH_');
        if (idx >= 0) {
          return decoded.substring(idx).toUpperCase();
        }
      } catch (_) {}
    }
    for (final candidate in [platformName, advertisedName]) {
      final idx = candidate.toUpperCase().indexOf('PH_');
      if (idx >= 0) {
        return candidate.substring(idx).toUpperCase();
      }
    }
    return null;
  }

  /// Classifies a scanned BLE device into a SORYNTH routing peer and assigns
  /// selection priority (online phones and Node 1 senders first).
  static SorynthDiscoveredPeer classifyDiscoveredPeer({
    required String advertisedName,
    String platformName = '',
    Map<int, List<int>> manufacturerData = const {},
    Map<String, List<int>> serviceDataByUuid = const {},
    List<String> serviceUuidStrings = const [],
    String fallbackId = '',
  }) {
    final mfg = manufacturerData[gatewayManufacturerId];
    if (mfg != null &&
        mfg.length >= phonePeerManufacturerTag.length &&
        mfg[0] == phonePeerManufacturerTag[0] &&
        mfg[1] == phonePeerManufacturerTag[1]) {
      final bool isOnline = mfg.length >= 3 && mfg[2] == 1;
      final int pendingCount = mfg.length >= 4 ? mfg[3] : 0;
      final peerId = extractPhonePeerId(
            advertisedName: advertisedName,
            platformName: platformName,
            serviceDataByUuid: serviceDataByUuid,
          ) ??
          (fallbackId.isNotEmpty ? fallbackId : 'PH_PEER');
      return SorynthDiscoveredPeer(
        type: isOnline
            ? SorynthPeerType.onlinePhoneGateway
            : SorynthPeerType.offlinePhoneRelay,
        peerId: peerId,
        priorityRank: isOnline ? 0 : 4,
        pendingCount: pendingCount,
      );
    }

    final peerIdFromService = extractPhonePeerId(
      advertisedName: advertisedName,
      platformName: platformName,
      serviceDataByUuid: serviceDataByUuid,
    );
    if (peerIdFromService != null) {
      return SorynthDiscoveredPeer(
        type: SorynthPeerType.offlinePhoneRelay,
        peerId: peerIdFromService,
        priorityRank: 4,
      );
    }

    if (isVictimSenderNodeName(platformName) ||
        isVictimSenderNodeName(advertisedName)) {
      final label = platformName.isNotEmpty ? platformName : advertisedName;
      return SorynthDiscoveredPeer(
        type: SorynthPeerType.node1Sender,
        peerId: label,
        priorityRank: 1,
      );
    }

    final upperCombined =
        '${platformName.toUpperCase()} ${advertisedName.toUpperCase()}';
    if (upperCombined.contains('GATEWAY') ||
        upperCombined.contains('SORYNTH-GW') ||
        upperCombined.startsWith('SORY-GW') ||
        (mfg != null &&
            mfg.length >= gatewayManufacturerTag.length &&
            mfg[0] == gatewayManufacturerTag[0] &&
            mfg[1] == gatewayManufacturerTag[1])) {
      final label = platformName.isNotEmpty
          ? platformName
          : (advertisedName.isNotEmpty ? advertisedName : 'SORYNTH-GW');
      return SorynthDiscoveredPeer(
        type: SorynthPeerType.gatewayNode,
        peerId: label,
        priorityRank: 2,
      );
    }

    if (upperCombined.contains(AppConstants.esp32RelayPrefix)) {
      final label = platformName.isNotEmpty ? platformName : advertisedName;
      return SorynthDiscoveredPeer(
        type: SorynthPeerType.relayNode,
        peerId: label,
        priorityRank: 3,
      );
    }

    final hasSorynthServiceUuid = serviceUuidStrings.any(
      (u) => u.toUpperCase() == AppConstants.esp32ServiceUuid,
    );
    if (hasSorynthServiceUuid) {
      return SorynthDiscoveredPeer(
        type: SorynthPeerType.offlinePhoneRelay,
        peerId: fallbackId.isNotEmpty ? fallbackId : 'SORYNTH-BLE',
        priorityRank: 4,
      );
    }

    return const SorynthDiscoveredPeer(
      type: SorynthPeerType.unknown,
      peerId: '',
      priorityRank: 99,
    );
  }

  /// Matches a BLE scan advertisement belonging to a SORYNTH Gateway, Relay node,
  /// or an offline carrier phone holding pending SOS alerts (`pendingCount > 0`).
  static bool isRelayBridgeAdvertisement({
    required String advertisedName,
    String platformName = '',
    Map<int, List<int>> manufacturerData = const {},
    List<String> serviceUuidStrings = const [],
  }) {
    if (isRelayBridgeNodeName(platformName) ||
        isRelayBridgeNodeName(advertisedName)) {
      return true;
    }

    // Never hijack Node 1 victim transmitters as relay gateways.
    final upperCombined =
        '${platformName.toUpperCase()} ${advertisedName.toUpperCase()}';
    if (upperCombined.contains('NODE1')) {
      return false;
    }

    final mfgPayload = manufacturerData[gatewayManufacturerId];
    if (mfgPayload != null &&
        mfgPayload.length >= gatewayManufacturerTag.length &&
        mfgPayload[0] == gatewayManufacturerTag[0] &&
        mfgPayload[1] == gatewayManufacturerTag[1]) {
      return true;
    }

    // Also pull from nearby offline SORYNTH carrier phones holding pending SOS items.
    if (mfgPayload != null &&
        mfgPayload.length >= 4 &&
        mfgPayload[0] == phonePeerManufacturerTag[0] &&
        mfgPayload[1] == phonePeerManufacturerTag[1] &&
        mfgPayload[3] > 0) {
      return true;
    }

    return false;
  }

  @override
  Future<bool> isBluetoothSupportedAndEnabled() async {
    try {
      final isSupported = await fbp.FlutterBluePlus.isSupported;
      if (!isSupported) return false;
      final adapterState = await fbp.FlutterBluePlus.adapterState.first
          .timeout(
            const Duration(seconds: 2),
            onTimeout: () => fbp.FlutterBluePlus.adapterStateNow,
          );
      return adapterState == fbp.BluetoothAdapterState.on;
    } catch (e) {
      debugPrint('[HardwareBLE] Error checking adapter state: $e');
      return false;
    }
  }

  bool get _isLiveAndroidRuntime =>
      !kIsWeb &&
      !Platform.environment.containsKey('FLUTTER_TEST') &&
      Platform.isAndroid;

  /// Ensures Android Nearby Devices runtime permissions (`BLUETOOTH_SCAN`,
  /// `BLUETOOTH_CONNECT`, `BLUETOOTH_ADVERTISE`) via the shared permission mutex.
  Future<bool> ensureBleRuntimePermissions({bool prompt = true}) async {
    if (!_isLiveAndroidRuntime) return true;
    try {
      var scan = await Permission.bluetoothScan.status;
      var connect = await Permission.bluetoothConnect.status;
      var advertise = await Permission.bluetoothAdvertise.status;

      if ((!scan.isGranted || !connect.isGranted || !advertise.isGranted) &&
          prompt &&
          !scan.isPermanentlyDenied &&
          !connect.isPermanentlyDenied) {
        final res = await GpsService.runSerializedPermission(() async {
          return [
            Permission.bluetoothScan,
            Permission.bluetoothConnect,
            Permission.bluetoothAdvertise,
          ].request();
        });
        scan = res[Permission.bluetoothScan] ?? scan;
        connect = res[Permission.bluetoothConnect] ?? connect;
        advertise = res[Permission.bluetoothAdvertise] ?? advertise;
      }

      final ok = scan.isGranted && connect.isGranted;
      if (!ok) {
        _updateTelemetry(
          _telemetry.copyWith(
            status: BleConnectionStatus.failed,
            lastMessage:
                'Bluetooth Nearby Devices permission required to scan & connect.',
          ),
        );
      }
      return ok;
    } catch (e) {
      debugPrint('[HardwareBLE] Permission check error: $e');
      return true;
    }
  }

  /// Attempts once to prompt turning ON the Bluetooth adapter if it is disabled.
  Future<bool> tryEnableBluetoothAdapter() async {
    if (await isBluetoothSupportedAndEnabled()) return true;
    if (!_isLiveAndroidRuntime) return false;
    try {
      await fbp.FlutterBluePlus.turnOn().timeout(const Duration(seconds: 5));
      await Future.delayed(const Duration(milliseconds: 350));
      return await isBluetoothSupportedAndEnabled();
    } catch (_) {
      return await isBluetoothSupportedAndEnabled();
    }
  }

  static bool _isConnectionDroppedError(Object error) {
    final lower = error.toString().toLowerCase();
    return lower.contains('fbp-code: 6') ||
        lower.contains('not connected') ||
        lower.contains('disconnected') ||
        lower.contains('gatt') && lower.contains('133');
  }

  Future<List<fbp.BluetoothDevice>> _getAllOsConnectedDevices() async {
    final map = <String, fbp.BluetoothDevice>{};
    for (final d in fbp.FlutterBluePlus.connectedDevices) {
      map[d.remoteId.str] = d;
    }
    try {
      final sys = await fbp.FlutterBluePlus.systemDevices([
        fbp.Guid(AppConstants.esp32ServiceUuid),
      ]).timeout(const Duration(seconds: 2));
      for (final d in sys) {
        map[d.remoteId.str] = d;
      }
    } catch (_) {}
    return map.values.toList();
  }

  @override
  Future<void> startScan(
      {Duration timeout = const Duration(seconds: 6)}) async {
    _isSosPipelineActive = true;
    _updateTelemetry(_telemetry.copyWith(status: BleConnectionStatus.scanning));
    _isConnecting = false;
    fbp.BluetoothDevice? matchedDevice;
    try {
      await _scanSubscription?.cancel();
      _scanSubscription = null;
      try {
        await fbp.FlutterBluePlus.stopScan();
      } catch (_) {}

      // Recover if Android OS still holds an active GATT connection to Node 1
      final osConnected = await _getAllOsConnectedDevices();
      for (final connected in osConnected) {
        final name = connected.platformName;
        final matchesNode1 = isVictimSenderNodeName(name) ||
            (name.isEmpty &&
                _lastNode1DeviceId != null &&
                connected.remoteId.str == _lastNode1DeviceId);
        if (matchesNode1 && !isRelayBridgeNodeName(name)) {
          debugPrint(
              '[HardwareBLE] Reusing already OS-connected ${name.isEmpty ? connected.remoteId.str : name}');
          await connectToNode(connected.remoteId.str);
          if (_telemetry.status == BleConnectionStatus.connected &&
              (_connectedDevice?.isConnected ?? false)) {
            return;
          }
          try {
            await connected.disconnect().timeout(const Duration(seconds: 2));
            await Future.delayed(const Duration(milliseconds: 300));
          } catch (_) {}
        }
      }

      final scanCompleter = Completer<fbp.BluetoothDevice?>();
      fbp.BluetoothDevice? fallbackDevice;
      SorynthDiscoveredPeer? fallbackPeer;
      int fallbackRssi = -999;
      Timer? fallbackGraceTimer;

      _scanSubscription =
          fbp.FlutterBluePlus.scanResults.listen((results) async {
        if (_isConnecting || scanCompleter.isCompleted) return;
        for (final r in results) {
          final pName = r.device.platformName;
          final aName = r.advertisementData.advName;
          final serviceDataMap = <String, List<int>>{
            for (final entry in r.advertisementData.serviceData.entries)
              entry.key.toString(): entry.value,
          };

          final serviceUuids = r.advertisementData.serviceUuids
              .map((g) => g.toString())
              .toList();

          var classified = classifyDiscoveredPeer(
            advertisedName: aName,
            platformName: pName,
            manufacturerData: r.advertisementData.manufacturerData,
            serviceDataByUuid: serviceDataMap,
            serviceUuidStrings: serviceUuids,
            fallbackId: r.device.remoteId.str,
          );

          // Support unnamed cached Node 1 reconnects
          if (!classified.isReachableForSosForward &&
              pName.isEmpty &&
              aName.isEmpty &&
              _lastNode1DeviceId != null &&
              r.device.remoteId.str == _lastNode1DeviceId) {
            classified = const SorynthDiscoveredPeer(
              type: SorynthPeerType.node1Sender,
              peerId: 'SORYNTH-NODE1',
              priorityRank: 1,
            );
          }

          if (!classified.isReachableForSosForward) continue;

          // Loop prevention: skip any peer already traversed in relayPath
          if (_excludedPeerIdsForScan.contains(classified.peerId.toUpperCase())) {
            continue;
          }

          // Connect immediately to Tier-1 peers (online phone gateway or Node 1)
          if (classified.priorityRank <= 1) {
            fallbackGraceTimer?.cancel();
            _isConnecting = true;
            _connectedPeerType = classified.type;
            matchedDevice = r.device;
            try {
              await fbp.FlutterBluePlus.stopScan();
            } catch (_) {}
            if (!scanCompleter.isCompleted) {
              scanCompleter.complete(r.device);
            }
            return;
          }

          // Otherwise retain highest-priority / strongest-RSSI fallback peer and
          // connect after a 2.5s grace window if no Tier-1 peer appears.
          if (fallbackPeer == null ||
              classified.priorityRank < fallbackPeer!.priorityRank ||
              (classified.priorityRank == fallbackPeer!.priorityRank &&
                  r.rssi > fallbackRssi)) {
            fallbackPeer = classified;
            fallbackDevice = r.device;
            fallbackRssi = r.rssi;
          }
          fallbackGraceTimer ??= Timer(const Duration(milliseconds: 2500), () {
            if (!scanCompleter.isCompleted && fallbackDevice != null) {
              scanCompleter.complete(fallbackDevice);
            }
          });
        }
      });

      await fbp.FlutterBluePlus.startScan(
        timeout: timeout,
        androidScanMode: fbp.AndroidScanMode.lowLatency,
      );

      matchedDevice =
          await scanCompleter.future.timeout(timeout, onTimeout: () => fallbackDevice);
      fallbackGraceTimer?.cancel();
      if (matchedDevice == fallbackDevice && fallbackPeer != null) {
        _connectedPeerType = fallbackPeer!.type;
      }
      await _scanSubscription?.cancel();
      _scanSubscription = null;
      try {
        await fbp.FlutterBluePlus.stopScan();
      } catch (_) {}

      if (matchedDevice != null) {
        final connected = await connectToNode(matchedDevice!.remoteId.str);
        if (!connected) {
          _isSosPipelineActive = false;
        }
      } else {
        _connectedPeerType = SorynthPeerType.unknown;
        _isSosPipelineActive = false;
        _updateTelemetry(_telemetry.copyWith(
          status: BleConnectionStatus.disconnected,
          lastMessage: 'No SORYNTH BLE device or relay peer found nearby.',
        ));
      }
    } catch (e) {
      debugPrint('[HardwareBLE] Scan error: $e');
      _isSosPipelineActive = false;
      _updateTelemetry(_telemetry.copyWith(
        status: BleConnectionStatus.failed,
        lastMessage: e.toString(),
      ));
    } finally {
      _isConnecting = false;
    }
  }

  @override
  Future<void> stopScan() async {
    try {
      await _scanSubscription?.cancel();
      _scanSubscription = null;
      await fbp.FlutterBluePlus.stopScan();
    } catch (_) {}
  }

  @override
  Future<bool> connectToNode(String deviceId) async {
    try {
      _updateTelemetry(
          _telemetry.copyWith(status: BleConnectionStatus.connecting));
      final device = fbp.BluetoothDevice.fromId(deviceId);

      // Retry once if Android raises transient GATT status=133 or drops during handshake
      for (int attempt = 0; attempt < 2; attempt++) {
        try {
          if (!device.isConnected) {
            await device.connect(timeout: const Duration(seconds: 7));
            await Future.delayed(const Duration(milliseconds: 160));
          }

          _connectedDevice = device;
          if (_activeRelayDoneCompleter != null &&
          !_activeRelayDoneCompleter!.isCompleted) {
        _activeRelayDoneCompleter!.complete();
      }
      await _connStateSubscription?.cancel();
          _connStateSubscription = device.connectionState.listen((state) {
            if (state == fbp.BluetoothConnectionState.disconnected &&
                _connectedDevice?.remoteId.str == device.remoteId.str) {
              _connectedDevice = null;
              _txCharacteristic = null;
              _rxCharacteristic = null;
              _updateTelemetry(_telemetry.copyWith(
                status: BleConnectionStatus.disconnected,
                lastMessage: 'Disconnected from physical ESP32',
              ));
            }
          });

          try {
            await device.requestMtu(247).timeout(const Duration(seconds: 4));
            await Future.delayed(const Duration(milliseconds: 100));
          } catch (_) {}

          final services = await device
              .discoverServices()
              .timeout(const Duration(seconds: 6));
          _txCharacteristic = null;
          _rxCharacteristic = null;
          for (final s in services) {
            if (s.uuid.toString().toUpperCase() ==
                AppConstants.esp32ServiceUuid) {
              for (final c in s.characteristics) {
                final uuid = c.uuid.toString().toUpperCase();
                if (uuid == AppConstants.esp32TxCharUuid) {
                  _txCharacteristic = c;
                } else if (uuid == AppConstants.esp32RxCharUuid) {
                  _rxCharacteristic = c;
                  await c
                      .setNotifyValue(true)
                      .timeout(const Duration(seconds: 4));
                  await Future.delayed(const Duration(milliseconds: 150));
                }
              }
            }
          }

          if (_txCharacteristic == null) {
            throw Exception(
                'Connected device missing SORYNTH GATT TX characteristic.');
          }
          if (!device.isConnected) {
            throw Exception(
                'ESP32 GATT link dropped before service readiness check.');
          }

          int rssi = -70;
          try {
            rssi = await device.readRssi().timeout(const Duration(seconds: 2));
          } catch (_) {}

          if (!device.isConnected) {
            throw Exception(
                'ESP32 GATT link dropped right after RSSI verification.');
          }

          _lastNode1DeviceId = _connectedPeerType == SorynthPeerType.node1Sender
              ? device.remoteId.str
              : _lastNode1DeviceId;
          final resolvedDeviceName = device.platformName.isNotEmpty
              ? device.platformName
              : (_connectedPeerType == SorynthPeerType.onlinePhoneGateway ||
                      _connectedPeerType == SorynthPeerType.offlinePhoneRelay
                  ? 'SORYNTH-PEER'
                  : 'SORYNTH-NODE1');
          _updateTelemetry(
            _telemetry.copyWith(
              status: BleConnectionStatus.connected,
              deviceName: resolvedDeviceName,
              deviceId: device.remoteId.str,
              rssi: rssi,
              lastMessage: 'Connected to $resolvedDeviceName',
            ),
          );
          return true;
        } catch (e) {
          debugPrint('[HardwareBLE] Connect attempt ${attempt + 1} failed: $e');
          _connectedDevice = null;
          _txCharacteristic = null;
          _rxCharacteristic = null;
          try {
            await device.disconnect().timeout(const Duration(seconds: 2));
          } catch (_) {}
          if (attempt == 0) {
            await Future.delayed(const Duration(milliseconds: 380));
          } else {
            rethrow;
          }
        }
      }
      return false;
    } catch (e) {
      debugPrint('[HardwareBLE] Connection error: $e');
      _connectedDevice = null;
      _txCharacteristic = null;
      _rxCharacteristic = null;
      _updateTelemetry(_telemetry.copyWith(
        status: BleConnectionStatus.failed,
        lastMessage: e.toString(),
      ));
      return false;
    }
  }

  @override
  Future<void> disconnect() async {
    try {
      if (_activeMeshCompleter != null && !_activeMeshCompleter!.isCompleted) {
        _activeMeshCompleter!.complete(
          const BleTransmissionResult(
            isSuccess: false,
            emergencyId: '',
            finalStatus: EmergencyStatus.queuedLocally,
            isSimulated: false,
            message: 'BLE SOS session cancelled or superseded.',
          ),
        );
      }
      if (_activeRelayDoneCompleter != null &&
          !_activeRelayDoneCompleter!.isCompleted) {
        _activeRelayDoneCompleter!.complete();
      }
      await _connStateSubscription?.cancel();
      _connStateSubscription = null;
      if (_txCharacteristic != null &&
          (_connectedDevice?.isConnected ?? false)) {
        try {
          await _txCharacteristic!
              .write(utf8.encode('#DISCONNECT#'), withoutResponse: true)
              .timeout(const Duration(milliseconds: 400));
          await Future.delayed(const Duration(milliseconds: 60));
        } catch (_) {}
      }
      await _connectedDevice?.disconnect().timeout(const Duration(seconds: 3));
    } catch (e) {
      debugPrint('[HardwareBLE] Disconnect error: $e');
    } finally {
      _connectedDevice = null;
      _txCharacteristic = null;
      _rxCharacteristic = null;
      _connectedPeerType = SorynthPeerType.unknown;
      _excludedPeerIdsForScan = const {};
      _isSosPipelineActive = false;
      _updateTelemetry(
        _telemetry.copyWith(
          status: BleConnectionStatus.disconnected,
          lastMessage: 'Disconnected from physical ESP32',
        ),
      );
    }
  }

  /// Syncs genuine phone GPS to Node 1 NVS cache for standalone SOS button fallback.
  Future<void> syncGpsToConnectedNode(
      double lat, double lng, double? accuracy) async {
    if (_txCharacteristic == null || _connectedDevice == null) return;
    if (lat == 0.0 && lng == 0.0) return;
    try {
      final frame =
          SorynthBleProtocol.buildLocationSyncFrame(lat, lng, accuracy);
      await _txCharacteristic!
          .write(utf8.encode(frame), withoutResponse: false)
          .timeout(const Duration(seconds: 2));
    } catch (_) {}
  }

  @override
  Future<BleTransmissionResult> transmitEmergencyPacket(
    EmergencyModel emergency, {
    void Function(String progressStep)? onProgress,
  }) async {
    _isSosPipelineActive = true;
    StreamSubscription<List<int>>? rxSub;
    try {
      for (int linkAttempt = 0; linkAttempt < 2; linkAttempt++) {
        if (_txCharacteristic == null ||
            _connectedDevice == null ||
            !_connectedDevice!.isConnected) {
          final targetId = _connectedDevice?.remoteId.str ?? _lastNode1DeviceId;
          var reconnected = false;
          if (targetId != null) {
            onProgress
                ?.call('Re-establishing BLE link to SORYNTH ESP32 Node 1...');
            reconnected = await connectToNode(targetId);
          }
          if (!reconnected) {
            setExcludedPeerIdsForScan(emergency.relayPath);
            await startScan(timeout: const Duration(seconds: 5));
            reconnected = _txCharacteristic != null &&
                _connectedDevice != null &&
                _connectedDevice!.isConnected;
          }
          if (!reconnected) {
            _updateTelemetry(
              _telemetry.copyWith(
                status: BleConnectionStatus.disconnected,
                lastMessage:
                    'Physical ESP32 link disconnected before transmit.',
              ),
            );
            return BleTransmissionResult(
              isSuccess: false,
              emergencyId: emergency.emergencyId,
              finalStatus: EmergencyStatus.queuedLocally,
              isSimulated: false,
              message:
                  'No physical ESP32 transceiver connected. Alert saved in offline queue (PENDING HARDWARE TRANSMISSION).',
            );
          }
        }

        _updateTelemetry(_telemetry.copyWith(
          status: BleConnectionStatus.transmitting,
          lastMessage: 'Sending CRC-16 BLE frames to ESP32...',
        ));

        final payloadJson = jsonEncode(emergency.toLoRaPayload());
        int mtuNow = _connectedDevice?.mtuNow ?? 23;
        if (mtuNow < 100 && _connectedDevice != null) {
          try {
            await _connectedDevice!
                .requestMtu(247)
                .timeout(const Duration(seconds: 3));
            await Future.delayed(const Duration(milliseconds: 100));
            mtuNow = _connectedDevice?.mtuNow ?? mtuNow;
          } catch (_) {}
        }
        final frameOverhead = 24 + emergency.emergencyId.length;
        final maxAttPayload = max(20, mtuNow - 3);
        final maxChunkBytes = mtuNow >= 200
            ? max(16, min(140, maxAttPayload - frameOverhead))
            : (mtuNow >= 100
                ? max(16, min(90, maxAttPayload - frameOverhead))
                : max(12, min(48, maxAttPayload - frameOverhead)));
        final frames = SorynthBleProtocol.buildChunkFrames(
          emergency.emergencyId,
          payloadJson,
          maxChunkBytes: maxChunkBytes,
        );

        final chunkAckCompleters = <int, Completer<bool>>{};
        final meshCompleter = Completer<BleTransmissionResult>();
        _activeMeshCompleter = meshCompleter;
        bool loraSentConfirmed = false;
        bool gatewayAcked = false;
        int confirmedHops = 1;
        String confirmedNode = _telemetry.deviceName ?? 'ESP32_NODE1';
        int? lastRssi;

        await rxSub?.cancel();
        if (_rxCharacteristic != null && !_rxCharacteristic!.isNotifying) {
          try {
            await _rxCharacteristic!
                .setNotifyValue(true)
                .timeout(const Duration(seconds: 3));
            await Future.delayed(const Duration(milliseconds: 140));
          } catch (_) {}
        }
        rxSub = _rxCharacteristic?.onValueReceived.listen((value) {
          try {
            final ackStr = utf8.decode(value, allowMalformed: true);
            final evt = SorynthBleProtocol.parseAckMessage(ackStr);
            if (evt == null) return;
            if (evt.messageId.isNotEmpty &&
                evt.messageId != emergency.emergencyId) {
              return;
            }

            if (evt.isChunkAck) {
              final c = chunkAckCompleters[evt.chunkSeq!];
              if (c != null && !c.isCompleted) c.complete(true);
              return;
            }
            if (evt.isCrcError) {
              final c = chunkAckCompleters[evt.chunkSeq!];
              if (c != null && !c.isCompleted) c.complete(false);
              return;
            }

            if (evt.isNode1Received) {
              final peerLabel = evt.nodeId ?? confirmedNode;
              onProgress?.call(
                  'Peer $peerLabel verified payload CRC-16. Forwarding over mesh...');
            } else if (evt.isLoraSent) {
              loraSentConfirmed = true;
              onProgress?.call(
                  '433MHz LoRa SOS packet transmitted. Searching nearby mesh/gateway nodes...');
            } else if (evt.isRelayStored) {
              confirmedHops = evt.hopCount ?? (emergency.hopCount + 1);
              confirmedNode = evt.nodeId ?? 'SORYNTH-PEER';
              onProgress?.call(
                  'SOS stored by nearby relay phone ($confirmedNode, hop $confirmedHops). Waiting uplink...');
              Future.delayed(const Duration(milliseconds: 1200), () {
                if (!meshCompleter.isCompleted) {
                  meshCompleter.complete(
                    BleTransmissionResult(
                      isSuccess: true,
                      emergencyId: emergency.emergencyId,
                      finalStatus: EmergencyStatus.relayReceived,
                      hopCount: confirmedHops,
                      relayNodes: [...emergency.relayPath, confirmedNode],
                      isSimulated: false,
                      rssi: lastRssi,
                      message:
                          'SOS accepted by nearby SORYNTH relay ($confirmedNode) for Store-Carry-Forward delivery.',
                    ),
                  );
                }
              });
            } else if (evt.isNode2Confirmed) {
              gatewayAcked = true;
              confirmedHops = evt.hopCount ?? 1;
              confirmedNode = evt.nodeId ?? 'ESP32_GATEWAY';
              lastRssi = evt.rssi;
              onProgress?.call(
                  'LoRa Gateway ($confirmedNode) confirmed reception ($confirmedHops hop). Waiting cloud uplink...');
              Future.delayed(const Duration(seconds: 8), () {
                if (!meshCompleter.isCompleted) {
                  meshCompleter.complete(
                    BleTransmissionResult(
                      isSuccess: true,
                      emergencyId: emergency.emergencyId,
                      finalStatus: EmergencyStatus.gatewayReceived,
                      hopCount: confirmedHops,
                      relayNodes: [confirmedNode],
                      isSimulated: false,
                      rssi: lastRssi,
                      message:
                          'Verified LoRa reception confirmed by $confirmedNode.',
                    ),
                  );
                }
              });
            } else if (evt.isBackendDelivered) {
              confirmedHops = evt.hopCount ?? confirmedHops;
              if (evt.nodeId != null) confirmedNode = evt.nodeId!;
              if (!meshCompleter.isCompleted) {
                meshCompleter.complete(
                  BleTransmissionResult(
                    isSuccess: true,
                    emergencyId: emergency.emergencyId,
                    finalStatus: EmergencyStatus.uploadedToServer,
                    hopCount: confirmedHops,
                    relayNodes: [confirmedNode],
                    isSimulated: false,
                    rssi: lastRssi,
                    message:
                        'End-to-end LoRa Gateway cloud delivery confirmed.',
                  ),
                );
              }
            }
          } catch (e) {
            debugPrint('[HardwareBLE] ACK parse error: $e');
          }
        });

        bool allChunksOk = true;
        int failedSeq = 1;
        bool lastChunkCrcError = false;
        try {
          onProgress?.call(
              'Sending ${frames.length} CRC-16 BLE chunk(s) to $confirmedNode...');
          for (int i = 0; i < frames.length; i++) {
            final seq = i + 1;
            bool chunkOk = false;
            for (int attempt = 0; attempt < 2 && !chunkOk; attempt++) {
              final c = Completer<bool>();
              chunkAckCompleters[seq] = c;
              await _txCharacteristic!
                  .write(
                    utf8.encode(frames[i]),
                    withoutResponse: false,
                  )
                  .timeout(const Duration(seconds: 3));
              if (_rxCharacteristic == null) {
                chunkOk = true;
                break;
              }
              bool timedOut = false;
              chunkOk = await c.future.timeout(
                const Duration(milliseconds: 3200),
                onTimeout: () {
                  timedOut = true;
                  return false;
                },
              );
              lastChunkCrcError = !chunkOk && !timedOut;
              if (!chunkOk && attempt < 1) {
                await Future.delayed(const Duration(milliseconds: 140));
              }
            }
            if (!chunkOk) {
              allChunksOk = false;
              failedSeq = seq;
              break;
            }
            if (i < frames.length - 1) {
              await Future.delayed(const Duration(milliseconds: 45));
            }
          }
        } catch (writeErr) {
          if (linkAttempt == 0 && _isConnectionDroppedError(writeErr)) {
            debugPrint(
                '[HardwareBLE] Write dropped ($writeErr), forcing clean reconnect & retry...');
            try {
              await _connectedDevice
                  ?.disconnect()
                  .timeout(const Duration(seconds: 2));
            } catch (_) {}
            _connectedDevice = null;
            _txCharacteristic = null;
            _rxCharacteristic = null;
            await Future.delayed(const Duration(milliseconds: 300));
            continue;
          }
          rethrow;
        }

        if (!allChunksOk) {
          if (linkAttempt == 0) {
            debugPrint(
                '[HardwareBLE] Chunk $failedSeq/${frames.length} ACK missing; forcing clean BLE reconnect & retry...');
            await rxSub?.cancel();
            rxSub = null;
            try {
              await _connectedDevice
                  ?.disconnect()
                  .timeout(const Duration(seconds: 2));
            } catch (_) {}
            _connectedDevice = null;
            _txCharacteristic = null;
            _rxCharacteristic = null;
            await Future.delayed(const Duration(milliseconds: 320));
            continue;
          }
          return BleTransmissionResult(
            isSuccess: false,
            emergencyId: emergency.emergencyId,
            finalStatus: EmergencyStatus.queuedLocally,
            isSimulated: false,
            message: lastChunkCrcError
                ? 'BLE chunk $failedSeq/${frames.length} failed CRC verification.'
                : 'BLE chunk $failedSeq/${frames.length} timed out awaiting peer ACK.',
          );
        }

        onProgress?.call(
            'Payload transferred to ESP32 DTN buffer. Waiting LoRa mesh confirmation...');

        final result = await meshCompleter.future.timeout(
          const Duration(seconds: 40),
          onTimeout: () {
            if (gatewayAcked) {
              return BleTransmissionResult(
                isSuccess: true,
                emergencyId: emergency.emergencyId,
                finalStatus: EmergencyStatus.gatewayReceived,
                hopCount: confirmedHops,
                relayNodes: [confirmedNode],
                isSimulated: false,
                rssi: lastRssi,
                message:
                    'LoRa Gateway confirmed reception ($confirmedNode). Cloud uplink pending.',
              );
            }
            return BleTransmissionResult(
              isSuccess: false,
              emergencyId: emergency.emergencyId,
              finalStatus: EmergencyStatus.transmittingViaLora,
              isSimulated: false,
              message: loraSentConfirmed
                  ? '433MHz LoRa SOS broadcast sent by Node 1; awaiting Gateway/cloud confirmation.'
                  : 'Packet stored in ESP32 LoRa DTN queue for Store-Carry-Forward relay.',
            );
          },
        );

        _updateTelemetry(_telemetry.copyWith(
          status: (_connectedDevice?.isConnected ?? false)
              ? BleConnectionStatus.connected
              : BleConnectionStatus.disconnected,
          currentHops: result.hopCount,
          rssi: result.rssi ?? _telemetry.rssi,
          lastMessage: result.message,
        ));
        return result;
      }

      return BleTransmissionResult(
        isSuccess: false,
        emergencyId: emergency.emergencyId,
        finalStatus: EmergencyStatus.queuedLocally,
        isSimulated: false,
        message: 'BLE connection dropped during retry.',
      );
    } catch (e) {
      final stillConnected = _connectedDevice?.isConnected ?? false;
      if (!stillConnected) {
        _connectedDevice = null;
        _txCharacteristic = null;
        _rxCharacteristic = null;
      }
      _updateTelemetry(_telemetry.copyWith(
        status: stillConnected
            ? BleConnectionStatus.connected
            : BleConnectionStatus.disconnected,
        lastMessage: 'Physical BLE transmission error: $e',
      ));
      return BleTransmissionResult(
        isSuccess: false,
        emergencyId: emergency.emergencyId,
        finalStatus: EmergencyStatus.failed,
        isSimulated: false,
        message: 'Physical BLE transmission error: $e',
      );
    } finally {
      _activeMeshCompleter = null;
      await rxSub?.cancel();
    }
  }

  /// Opportunistically connects to a nearby offline LoRa Gateway/Relay node (`SORYNTH-GW-` / `SORYNTH-RL_`),
  /// pulls queued `#RELAY#` SOS alerts, passes each to [onUploadRelayPacket], and sends `#RELAY_ACK#` back.
  Future<int> relayNearbyGatewayAlerts({
    required Future<bool> Function(BleRelayPacket packet) onUploadRelayPacket,
    Duration scanDuration = const Duration(seconds: 4),
    Duration listenDuration = const Duration(seconds: 8),
  }) async {
    int relayedCount = 0;
    if (_isSosPipelineActive || _isConnecting) return 0;
    if (!(await isBluetoothSupportedAndEnabled())) return 0;
    if (_isSosPipelineActive || _isConnecting) return 0;

    fbp.BluetoothDevice? targetGateway;
    for (final connected in await _getAllOsConnectedDevices()) {
      if (isRelayBridgeNodeName(connected.platformName)) {
        targetGateway = connected;
        break;
      }
    }

    if (targetGateway == null) {
      StreamSubscription? sub;
      final scanCompleter = Completer<fbp.BluetoothDevice?>();
      fbp.BluetoothDevice? fallbackRelay;
      int fallbackRank = 99;
      int fallbackRssi = -999;
      try {
        sub = fbp.FlutterBluePlus.scanResults.listen((results) async {
          if (scanCompleter.isCompleted || _isSosPipelineActive) return;
          for (final r in results) {
            final pName = r.device.platformName;
            final aName = r.advertisementData.advName;
            final mfg = r.advertisementData.manufacturerData;
            final serviceUuids = r.advertisementData.serviceUuids
                .map((g) => g.toString())
                .toList();
            if (!isRelayBridgeAdvertisement(
              advertisedName: aName,
              platformName: pName,
              manufacturerData: mfg,
              serviceUuidStrings: serviceUuids,
            )) {
              continue;
            }
            final upperCombined =
                '${pName.toUpperCase()} ${aName.toUpperCase()}';
            final mfgPayload = mfg[gatewayManufacturerId];
            final isGateway = upperCombined.contains('GATEWAY') ||
                upperCombined.contains('SORYNTH-GW') ||
                upperCombined.startsWith('SORY-GW') ||
                (mfgPayload != null &&
                    mfgPayload.length >= gatewayManufacturerTag.length &&
                    mfgPayload[0] == gatewayManufacturerTag[0] &&
                    mfgPayload[1] == gatewayManufacturerTag[1]);
            final rank = isGateway
                ? 0
                : (upperCombined.contains(AppConstants.esp32RelayPrefix)
                    ? 1
                    : 2);

            if (rank == 0) {
              try {
                await fbp.FlutterBluePlus.stopScan();
              } catch (_) {}
              if (!scanCompleter.isCompleted) {
                scanCompleter.complete(r.device);
              }
              return;
            }
            if (rank < fallbackRank ||
                (rank == fallbackRank && r.rssi > fallbackRssi)) {
              fallbackRank = rank;
              fallbackRssi = r.rssi;
              fallbackRelay = r.device;
            }
          }
        });

        try {
          await fbp.FlutterBluePlus.stopScan();
        } catch (_) {}
        await fbp.FlutterBluePlus.startScan(
          timeout: scanDuration,
          androidScanMode: fbp.AndroidScanMode.lowLatency,
        );
        targetGateway = await scanCompleter.future
            .timeout(scanDuration, onTimeout: () => fallbackRelay);
      } finally {
        await sub?.cancel();
        try {
          if (!_isSosPipelineActive) {
            await fbp.FlutterBluePlus.stopScan();
          }
        } catch (_) {}
      }
    }

    if (targetGateway == null || _isSosPipelineActive) return 0;

    StreamSubscription<List<int>>? rxSub;
    final pendingUploads = <Future<void>>[];
    final relayDoneCompleter = Completer<void>();
    _activeRelayDoneCompleter = relayDoneCompleter;
    _activeRelayGatewayDevice = targetGateway;
    Timer? idleExtendTimer;
    void resetIdleTimer() {
      idleExtendTimer?.cancel();
      idleExtendTimer = Timer(listenDuration, () {
        if (!relayDoneCompleter.isCompleted) {
          relayDoneCompleter.complete();
        }
      });
    }
    try {
      if (!targetGateway.isConnected) {
        await targetGateway.connect(timeout: const Duration(seconds: 5));
        await Future.delayed(const Duration(milliseconds: 120));
      }
      try {
        await targetGateway.requestMtu(247).timeout(const Duration(seconds: 4));
      } catch (_) {}

      final services = await targetGateway
          .discoverServices()
          .timeout(const Duration(seconds: 5));
      fbp.BluetoothCharacteristic? txChar;
      fbp.BluetoothCharacteristic? rxChar;

      for (final s in services) {
        if (s.uuid.toString().toUpperCase() == AppConstants.esp32ServiceUuid) {
          for (final c in s.characteristics) {
            final u = c.uuid.toString().toUpperCase();
            if (u == AppConstants.esp32TxCharUuid) txChar = c;
            if (u == AppConstants.esp32RxCharUuid) rxChar = c;
          }
        }
      }

      if (txChar == null || rxChar == null) {
        throw StateError(
          'Gateway is missing the SORYNTH BLE relay characteristics.',
        );
      }

      final ackedIds = <String>{};
      final inFlightIds = <String>{};
      final relayAssembler = RelayPartAssembler();
      // Serialize GATT characteristic writes so concurrent uploads of back-to-back
      // alerts never collide with Android flutter_blue_plus "write in progress".
      Future<void> gattWriteChain = Future.value();
      rxSub = rxChar.onValueReceived.listen((bytes) {
        final raw = utf8.decode(bytes, allowMalformed: true).trim();
        if (raw == '#RELAY_EMPTY') {
          idleExtendTimer?.cancel();
          if (!relayDoneCompleter.isCompleted) {
            relayDoneCompleter.complete();
          }
          return;
        }
        // Any valid incoming relay/part frame resets the idle window so multi-alert
        // bursts are never cut off mid-transfer.
        if (raw.startsWith('#RELAY#') || raw.startsWith('#RPART#')) {
          resetIdleTimer();
        }
        final pkt = relayAssembler.acceptFrame(raw);
        if (pkt == null ||
            ackedIds.contains(pkt.messageId) ||
            inFlightIds.contains(pkt.messageId)) {
          return;
        }
        inFlightIds.add(pkt.messageId);
        final fut = () async {
          try {
            final uploaded = await onUploadRelayPacket(pkt);
            if (uploaded) {
              ackedIds.add(pkt.messageId);
              relayedCount++;
              gattWriteChain = gattWriteChain.then((_) async {
                await txChar!
                    .write(
                      utf8.encode('#RELAY_ACK#${pkt.messageId}#OK'),
                      withoutResponse: false,
                    )
                    .timeout(const Duration(seconds: 4));
              });
              await gattWriteChain;
            }
          } catch (e) {
            debugPrint(
                '[HardwareBLE] Relay upload/ACK error for ${pkt.messageId}: $e');
          } finally {
            inFlightIds.remove(pkt.messageId);
          }
        }();
        pendingUploads.add(fut);
      });
      await rxChar.setNotifyValue(true).timeout(const Duration(seconds: 4));
      await Future.delayed(const Duration(milliseconds: 120));
      gattWriteChain = gattWriteChain.then((_) async {
        await txChar!
            .write(utf8.encode('#RELAY_SYNC'), withoutResponse: false)
            .timeout(const Duration(seconds: 2));
      });
      await gattWriteChain;

      resetIdleTimer();
      await relayDoneCompleter.future;
      idleExtendTimer?.cancel();
      while (pendingUploads.isNotEmpty) {
        final batch = List<Future<void>>.from(pendingUploads);
        pendingUploads.clear();
        await Future.wait(batch);
      }
    } catch (e) {
      debugPrint('[HardwareBLE] Gateway relay bridge error: $e');
      rethrow;
    } finally {
      idleExtendTimer?.cancel();
      _activeRelayDoneCompleter = null;
      _activeRelayGatewayDevice = null;
      await rxSub?.cancel();
      try {
        await targetGateway.disconnect().timeout(const Duration(seconds: 3));
      } catch (_) {}
    }

    return relayedCount;
  }

  @override
  void dispose() {
    _scanSubscription?.cancel();
    _connStateSubscription?.cancel();
    _telemetryController.close();
  }
}
