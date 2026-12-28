import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import '../../core/constants/app_constants.dart';
import '../models/emergency_model.dart';
import 'bluetooth_service.dart';

/// Result returned after handling a complete incoming SOS payload from a BLE peer.
class BleMeshInboundAck {
  final bool backendDelivered;
  final int hops;
  final String peerId;

  const BleMeshInboundAck({
    required this.backendDelivered,
    required this.hops,
    required this.peerId,
  });
}

class _ReassemblySession {
  final String messageId;
  final int totalChunks;
  final Map<int, String> chunks = {};
  DateTime updatedAt = DateTime.now();

  _ReassemblySession(this.messageId, this.totalChunks);
}

/// Manages the Android native BLE GATT Server + Advertiser so a participating
/// SORYNTH phone can accept incoming SOS packets from offline nearby phones
/// and expose carried DTN relay items via `#RELAY#` / `#RELAY_SYNC`.
class BleMeshPeripheralService {
  static const MethodChannel _method =
      MethodChannel('com.sorynth.app/ble_mesh_peripheral');
  static const EventChannel _events =
      EventChannel('com.sorynth.app/ble_mesh_peripheral_events');

  final String peerId;
  final bool Function(String emergencyId)? isAlreadyDelivered;
  final Future<BleMeshInboundAck> Function(EmergencyModel packet)?
      onInboundEmergency;
  final Future<void> Function()? onBeforeRelaySync;
  final List<EmergencyModel> Function()? onProvidePendingRelayItems;
  final Future<void> Function(String emergencyId)? onRelayAcked;
  final Future<void> Function(String emergencyId, bool delivered)? onNativeSync;

  StreamSubscription<dynamic>? _eventSub;
  final Map<String, _ReassemblySession> _sessions = {};
  bool _isRunning = false;

  BleMeshPeripheralService({
    required this.peerId,
    this.isAlreadyDelivered,
    this.onInboundEmergency,
    this.onBeforeRelaySync,
    this.onProvidePendingRelayItems,
    this.onRelayAcked,
    this.onNativeSync,
  });

  bool get isRunning => _isRunning;

  Future<bool> start({
    required bool isOnline,
    required int pendingCount,
    String? supabaseUrl,
    String? supabaseAnonKey,
  }) async {
    if (kIsWeb) return false;
    try {
      _eventSub ??= _events.receiveBroadcastStream().listen(
            _onNativeEvent,
            onError: (Object e) {
              debugPrint('[BleMeshPeripheral] Event stream error: $e');
            },
          );
      final ok = await _method.invokeMethod<bool>('start', {
        'peerId': peerId,
        'isOnline': isOnline,
        'pendingCount': pendingCount,
        if (supabaseUrl != null) 'supabaseUrl': supabaseUrl,
        if (supabaseAnonKey != null) 'supabaseAnonKey': supabaseAnonKey,
      });
      _isRunning = ok == true;
      return _isRunning;
    } on MissingPluginException {
      return false;
    } catch (e) {
      debugPrint('[BleMeshPeripheral] Start skipped: $e');
      return false;
    }
  }

  Future<List<EmergencyModel>> drainNativeQueuedEmergencies() async {
    if (kIsWeb) return const [];
    try {
      final rawItems =
          await _method.invokeMethod<List<dynamic>>('drainNativeQueue');
      if (rawItems == null || rawItems.isEmpty) return const [];
      final out = <EmergencyModel>[];
      for (final raw in rawItems) {
        if (raw is! String || raw.trim().isEmpty) continue;
        try {
          final parsed = jsonDecode(raw);
          if (parsed is Map<String, dynamic>) {
            final id = (parsed['id'] ?? parsed['emergency_id'] ?? '').toString();
            out.add(
              EmergencyModel.fromCompactMeshPayload(
                parsed,
                fallbackId: id.isEmpty ? 'MESH_BG' : id,
                status: EmergencyStatus.relayReceived,
              ),
            );
          }
        } catch (_) {}
      }
      return out;
    } on MissingPluginException {
      return const [];
    } catch (e) {
      debugPrint('[BleMeshPeripheral] drainNativeQueue failed: $e');
      return const [];
    }
  }

  Future<void> markDeliveredInNative(String emergencyId) async {
    if (kIsWeb || emergencyId.isEmpty) return;
    try {
      await _method.invokeMethod<bool>('markDelivered', {
        'emergencyId': emergencyId,
      });
    } on MissingPluginException {
      // Non-Android / unit test environment
    } catch (e) {
      debugPrint('[BleMeshPeripheral] markDelivered failed: $e');
    }
  }

  Future<void> updateState({
    required bool isOnline,
    required int pendingCount,
  }) async {
    if (kIsWeb || !_isRunning) return;
    try {
      await _method.invokeMethod<bool>('updateState', {
        'peerId': peerId,
        'isOnline': isOnline,
        'pendingCount': pendingCount,
      });
    } on MissingPluginException {
      // Non-Android / unit test environment
    } catch (e) {
      debugPrint('[BleMeshPeripheral] updateState failed: $e');
    }
  }

  Future<void> stop() async {
    await _eventSub?.cancel();
    _eventSub = null;
    _isRunning = false;
    _sessions.clear();
    if (kIsWeb) return;
    try {
      await _method.invokeMethod<bool>('stop');
    } catch (_) {}
  }

  void _onNativeEvent(dynamic rawEvent) {
    if (rawEvent is! Map) return;
    final map = Map<String, dynamic>.from(rawEvent);
    final type = map['type']?.toString();
    final address = map['address']?.toString() ?? '';

    if (type == 'disconnected') {
      _sessions.remove(address);
      return;
    }

    if (type == 'native_sync') {
      final id = map['emergencyId']?.toString() ?? '';
      final delivered = map['delivered'] == true;
      if (onNativeSync != null) {
        unawaited(onNativeSync!(id, delivered));
      }
      return;
    }

    if (type == 'write') {
      final payload = map['payload']?.toString() ?? '';
      final mtu = (map['mtu'] as num?)?.toInt() ?? 23;
      unawaited(
        handleIncomingFrame(
          peerAddress: address,
          rawFrame: payload,
          peerMtu: mtu,
          sendNotify: (resp) => _sendNotify(address, resp),
        ),
      );
    }
  }

  Future<void> _sendNotify(String address, String payload) async {
    try {
      await _method.invokeMethod<bool>('notify', {
        'deviceAddress': address,
        'payload': payload,
      });
    } catch (e) {
      debugPrint('[BleMeshPeripheral] notify failed: $e');
    }
  }

  /// Processes a single incoming GATT RX frame (`#SORYNTH#...`, JSON `{...}`,
  /// `#RELAY_SYNC`, `#RELAY_ACK#`) identically to ESP32 firmware and pushes
  /// `#ACK#` / `#RELAY#` notifications via [sendNotify].
  @visibleForTesting
  Future<void> handleIncomingFrame({
    required String peerAddress,
    required String rawFrame,
    required Future<void> Function(String payload) sendNotify,
    int peerMtu = 247,
  }) async {
    final frame = rawFrame.trim();
    if (frame.isEmpty) return;

    if (frame == '#DISCONNECT#' || frame.startsWith('#LOC#')) {
      return;
    }

    // 1. Central peer requests queued relay alerts (`#RELAY_SYNC`)
    if (frame.toUpperCase() == '#RELAY_SYNC') {
      // Drain any SOS captured headlessly while UI was closed before serving queue
      await onBeforeRelaySync?.call();
      final items = onProvidePendingRelayItems?.call() ?? const [];
      if (items.isEmpty) {
        await sendNotify('#RELAY_EMPTY');
        return;
      }
      final maxChunk = (peerMtu - 36).clamp(32, 160);
      for (final item in items) {
        final relayFrames = SorynthBleProtocol.buildRelayPushFrames(
          emergencyId: item.emergencyId,
          hopCount: item.hopCount,
          relayPath: item.relayPath,
          payloadJson: jsonEncode(item.toLoRaPayload()),
          maxNotifyBytes: maxChunk,
        );
        for (final rf in relayFrames) {
          await sendNotify(rf);
          await Future.delayed(const Duration(milliseconds: 120));
        }
      }
      return;
    }

    // 2. Central peer acknowledges uploading one of our queued alerts
    if (frame.startsWith('#RELAY_ACK#')) {
      final parts = frame.split('#');
      if (parts.length >= 3 && parts[2].trim().isNotEmpty) {
        await onRelayAcked?.call(parts[2].trim());
        final remaining = onProvidePendingRelayItems?.call() ?? const [];
        if (remaining.isEmpty) {
          await sendNotify('#RELAY_EMPTY');
        }
      }
      return;
    }

    // 3. Direct unchunked JSON emergency fallback
    if (frame.startsWith('{') && frame.endsWith('}')) {
      try {
        final parsed = jsonDecode(frame);
        if (parsed is Map<String, dynamic>) {
          final id =
              (parsed['id'] ?? parsed['emergency_id'] ?? parsed['message_id'] ?? '')
                  .toString();
          if (id.isNotEmpty) {
            await _acceptCompletePayload(id, parsed, sendNotify);
          }
        }
      } catch (_) {}
      return;
    }

    // 4. Standard SORYNTH CRC-16/IBM chunk frame: #SORYNTH#<msgId>#<seq>/<total>#<chunk>#<crc4>
    if (!frame.startsWith('#SORYNTH#')) return;

    final firstHash = frame.indexOf('#', 9);
    if (firstHash <= 9) return;
    final msgId = frame.substring(9, firstHash);

    final secondHash = frame.indexOf('#', firstHash + 1);
    if (secondHash <= firstHash) return;
    final seqTotal = frame.substring(firstHash + 1, secondHash);

    final slashIdx = seqTotal.indexOf('/');
    if (slashIdx <= 0) return;
    final seq = int.tryParse(seqTotal.substring(0, slashIdx));
    final total = int.tryParse(seqTotal.substring(slashIdx + 1));

    final lastHash = frame.lastIndexOf('#');
    if (lastHash <= secondHash || seq == null || total == null) return;

    final chunkData = frame.substring(secondHash + 1, lastHash);
    final crcHex = frame.substring(lastHash + 1).toUpperCase();

    if (msgId.isEmpty || total < 1 || total > 32 || seq < 1 || seq > total) {
      return;
    }

    final expectedCrc = SorynthBleProtocol.formatCrcHex(
      SorynthBleProtocol.calculateCrc16Ibm(utf8.encode(chunkData)),
    );
    if (expectedCrc != crcHex) {
      await sendNotify('#ACK#$msgId#$seq#CRC_ERROR');
      return;
    }

    // Short-circuit duplicates that were already delivered to backend!
    if (isAlreadyDelivered?.call(msgId) == true) {
      await sendNotify('#ACK#$msgId#$seq#OK');
      await sendNotify('#ACK#$msgId#BACKEND_DELIVERED#OK#$peerId');
      return;
    }

    var session = _sessions[peerAddress];
    final now = DateTime.now();
    if (session == null ||
        session.messageId != msgId ||
        session.totalChunks != total ||
        now.difference(session.updatedAt) > const Duration(seconds: 20)) {
      session = _ReassemblySession(msgId, total);
      _sessions[peerAddress] = session;
    }
    session.updatedAt = now;
    session.chunks[seq] = chunkData;

    await sendNotify('#ACK#$msgId#$seq#OK');

    if (session.chunks.length >= session.totalChunks) {
      final buf = StringBuffer();
      for (int i = 1; i <= session.totalChunks; i++) {
        final part = session.chunks[i];
        if (part == null) return;
        buf.write(part);
      }
      _sessions.remove(peerAddress);

      final jsonStr = buf.toString().trim();
      try {
        final decoded = jsonDecode(jsonStr);
        if (decoded is Map<String, dynamic>) {
          await _acceptCompletePayload(msgId, decoded, sendNotify);
        }
      } catch (_) {}
    }
  }

  Future<void> _acceptCompletePayload(
    String msgId,
    Map<String, dynamic> decoded,
    Future<void> Function(String payload) sendNotify,
  ) async {
    if (isAlreadyDelivered?.call(msgId) == true) {
      await sendNotify('#ACK#$msgId#BACKEND_DELIVERED#OK#$peerId');
      return;
    }

    final emergency = EmergencyModel.fromCompactMeshPayload(
      decoded,
      fallbackId: msgId,
    );
    final updatedPath = List<String>.from(emergency.relayPath);
    if (!updatedPath.contains(peerId)) {
      updatedPath.add(peerId);
    }
    final nextHops = emergency.hopCount + 1;

    await Future.delayed(const Duration(milliseconds: 35));
    await sendNotify('#ACK#$msgId#NODE1_RECEIVED#OK#$peerId');

    if (onInboundEmergency != null) {
      final carried = emergency.copyWith(
        hopCount: nextHops,
        relayPath: updatedPath,
      );
      final ack = await onInboundEmergency!(carried);
      await Future.delayed(const Duration(milliseconds: 35));
      if (ack.backendDelivered) {
        await sendNotify(
            '#ACK#$msgId#BACKEND_DELIVERED#OK#${ack.peerId}#${ack.hops}');
      } else {
        await sendNotify(
            '#ACK#$msgId#RELAY_STORED#OK#${ack.peerId}#${ack.hops}');
      }
    } else {
      await Future.delayed(const Duration(milliseconds: 35));
      await sendNotify('#ACK#$msgId#RELAY_STORED#OK#$peerId#$nextHops');
    }
  }
}
