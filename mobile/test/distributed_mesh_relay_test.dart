import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sorynth/core/constants/app_constants.dart';
import 'package:sorynth/data/models/emergency_model.dart';
import 'package:sorynth/data/repositories/emergency_repository.dart';
import 'package:sorynth/data/services/ble_mesh_peripheral_service.dart';
import 'package:sorynth/data/services/bluetooth_service.dart';
import 'package:sorynth/data/services/connectivity_service.dart';
import 'package:sorynth/data/services/gps_service.dart';
import 'package:sorynth/data/services/offline_storage_service.dart';
import 'package:sorynth/data/services/supabase_service.dart';

class _ConfigurableMockConnectivity extends ConnectivityService {
  bool online;
  _ConfigurableMockConnectivity({required this.online})
      : super(initialize: false);

  @override
  Future<bool> checkActualInternetReachability() async => online;
}

class _ConfigurableMockGps extends GpsService {
  @override
  Future<GpsResult> getCurrentLocation({
    Duration timeout = const Duration(seconds: 10),
  }) async {
    return GpsResult(
      isSuccess: true,
      latitude: 12.9141,
      longitude: 74.8560,
      accuracy: 14.0,
      timestamp: DateTime.now(),
    );
  }

  @override
  Future<GpsResult?> getCachedLastKnownGps() async {
    return GpsResult(
      isSuccess: true,
      latitude: 12.9141,
      longitude: 74.8560,
      accuracy: 40.0,
      timestamp: DateTime.now(),
    );
  }
}

class _ConfigurableMockSupabase extends SupabaseService {
  final List<String> submittedIds = [];

  @override
  bool get isConfigured => true;

  @override
  Future<Map<String, dynamic>> submitSosAlert(EmergencyModel emergency) async {
    submittedIds.add(emergency.emergencyId);
    return {
      'success': true,
      'emergency_code': emergency.emergencyId,
      'is_duplicate': false,
    };
  }
}

class _MeshPeerBleMock implements BluetoothService {
  final _controller = StreamController<BleTelemetry>.broadcast();
  BleTelemetry _telemetry = const BleTelemetry(
    status: BleConnectionStatus.disconnected,
    isSimulated: false,
  );
  bool peerNearby = true;
  EmergencyStatus nextResultStatus = EmergencyStatus.gatewayReceived;
  final List<String> transmittedIds = [];
  int scanCalls = 0;
  int disconnectCalls = 0;

  @override
  BleTelemetry get currentTelemetry => _telemetry;

  @override
  Stream<BleTelemetry> get telemetryStream => _controller.stream;

  @override
  bool get isSimulated => false;

  @override
  String get modeLabel => 'MESH_MOCK';

  @override
  Future<bool> isBluetoothSupportedAndEnabled() async => true;

  @override
  Future<void> startScan({Duration timeout = const Duration(seconds: 6)}) async {
    scanCalls++;
    if (peerNearby) {
      _telemetry = _telemetry.copyWith(
        status: BleConnectionStatus.connected,
        deviceName: 'SORYNTH-PH_PEER1',
      );
    } else {
      _telemetry = _telemetry.copyWith(
        status: BleConnectionStatus.disconnected,
      );
    }
  }

  @override
  Future<void> stopScan() async {}

  @override
  Future<bool> connectToNode(String deviceId) async => peerNearby;

  @override
  Future<void> disconnect() async {
    disconnectCalls++;
    _telemetry = _telemetry.copyWith(status: BleConnectionStatus.disconnected);
  }

  @override
  Future<BleTransmissionResult> transmitEmergencyPacket(
    EmergencyModel emergency, {
    void Function(String progressStep)? onProgress,
  }) async {
    transmittedIds.add(emergency.emergencyId);
    return BleTransmissionResult(
      isSuccess: true,
      emergencyId: emergency.emergencyId,
      finalStatus: nextResultStatus,
      hopCount: emergency.hopCount + 1,
      relayNodes: [...emergency.relayPath, 'PH_PEER1'],
      isSimulated: false,
      message: 'Relayed via nearby SORYNTH phone peer',
    );
  }

  @override
  void dispose() {
    _controller.close();
  }
}

EmergencyModel _sampleEmergency({
  String id = 'SOR778899',
  int hopCount = 0,
  List<String> relayPath = const [],
  EmergencyStatus status = EmergencyStatus.queuedLocally,
}) {
  return EmergencyModel(
    emergencyId: id,
    personId: 'GUEST_MESH01',
    personName: 'Asha Victim',
    phone: '+919876543210',
    latitude: 12.9141,
    longitude: 74.8560,
    accuracy: 8.0,
    emergencyType: EmergencyType.medical,
    message: 'Need ambulance near east bridge',
    communicationMethod: CommunicationMethod.bluetoothLora,
    status: status,
    timestamp: DateTime.utc(2026, 12, 3, 18, 0),
    hopCount: hopCount,
    relayPath: relayPath,
    isGuest: true,
    wasQueuedOffline: true,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Distributed BLE Mesh Protocol & Peer Classification', () {
    test('Prioritizes online phone > Node 1 > Gateway/Relay > offline phone carrier', () {
      final onlinePhone = FlutterBluePlusBluetoothService.classifyDiscoveredPeer(
        advertisedName: '',
        manufacturerData: const {
          0xFFFF: [0x50, 0x48, 1, 0],
        },
        serviceDataByUuid: {
          AppConstants.esp32ServiceUuid: utf8.encode('SORYNTH-PH_A1B2'),
        },
      );
      final node1 = FlutterBluePlusBluetoothService.classifyDiscoveredPeer(
        advertisedName: 'SORYNTH-NODE1',
      );
      final gateway = FlutterBluePlusBluetoothService.classifyDiscoveredPeer(
        advertisedName: 'SORYNTH-GW-NODE2',
        manufacturerData: const {
          0xFFFF: [0x47, 0x57],
        },
      );
      final offlineCarrier =
          FlutterBluePlusBluetoothService.classifyDiscoveredPeer(
        advertisedName: '',
        manufacturerData: const {
          0xFFFF: [0x50, 0x48, 0, 2],
        },
        serviceDataByUuid: {
          AppConstants.esp32ServiceUuid: utf8.encode('SORYNTH-PH_C3D4'),
        },
      );

      expect(onlinePhone.type, SorynthPeerType.onlinePhoneGateway);
      expect(onlinePhone.peerId, 'PH_A1B2');
      expect(node1.type, SorynthPeerType.node1Sender);
      expect(gateway.type, SorynthPeerType.gatewayNode);
      expect(offlineCarrier.type, SorynthPeerType.offlinePhoneRelay);
      expect(offlineCarrier.pendingCount, 2);

      expect(onlinePhone.priorityRank, lessThan(node1.priorityRank));
      expect(node1.priorityRank, lessThan(gateway.priorityRank));
      expect(gateway.priorityRank, lessThan(offlineCarrier.priorityRank));

      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: '',
          manufacturerData: const {
            0xFFFF: [0x50, 0x48, 0, 2],
          },
        ),
        isTrue,
      );

      final uuidOnlyPeer = FlutterBluePlusBluetoothService.classifyDiscoveredPeer(
        advertisedName: '',
        serviceUuidStrings: [AppConstants.esp32ServiceUuid],
        fallbackId: 'AA:11:22:33:44:55',
      );
      expect(uuidOnlyPeer.type, SorynthPeerType.offlinePhoneRelay);
      expect(uuidOnlyPeer.isReachableForSosForward, isTrue);
    });

    test('RelayPartAssembler reassembles chunked #RPART# frames into BleRelayPacket', () {
      final frames = SorynthBleProtocol.buildRelayPushFrames(
        emergencyId: 'SOR554433',
        hopCount: 2,
        relayPath: const ['PH_1111', 'RL_2222'],
        payloadJson:
            '{"id":"SOR554433","t":"FIRE","lat":12.55,"lng":75.38,"acc":6,"g":1,"n":"Kiran","m":"Warehouse fire with heavy smoke and two trapped workers"}',
        maxNotifyBytes: 75,
      );

      expect(frames.length, greaterThan(1));
      final assembler = RelayPartAssembler();
      BleRelayPacket? parsed;
      for (final f in frames) {
        parsed = assembler.acceptFrame(f);
      }

      expect(parsed, isNotNull);
      expect(parsed!.messageId, 'SOR554433');
      expect(parsed.hopCount, 2);
      expect(parsed.relayPath, ['PH_1111', 'RL_2222']);
      expect(parsed.payload['t'], 'FIRE');
    });
  });

  group('BleMeshPeripheralService inbound reassembly, dedup & relay sync', () {
    test('Reassembles valid #SORYNTH# chunks, rejects bad CRC, and short-circuits delivered IDs', () async {
      bool delivered = false;
      final inboundReceived = <EmergencyModel>[];
      final ackedIds = <String>[];
      final queued = [_sampleEmergency(id: 'SOR330011', hopCount: 1, relayPath: const ['PH_SRC'])];

      final peripheral = BleMeshPeripheralService(
        peerId: 'PH_DEST',
        isAlreadyDelivered: (id) => delivered && id == 'SOR330011',
        onInboundEmergency: (em) async {
          inboundReceived.add(em);
          delivered = true;
          return BleMeshInboundAck(
            backendDelivered: true,
            hops: em.hopCount,
            peerId: 'PH_DEST',
          );
        },
        onProvidePendingRelayItems: () =>
            delivered ? const [] : List<EmergencyModel>.from(queued),
        onRelayAcked: (id) async {
          ackedIds.add(id);
        },
      );

      final notifications = <String>[];
      // Corrupted CRC frame must return CRC_ERROR and never deliver
      await peripheral.handleIncomingFrame(
        peerAddress: 'AA:BB:CC:DD:EE:01',
        rawFrame: '#SORYNTH#SOR330011#1/1#{"id":"SOR330011"}#0000',
        sendNotify: (msg) async => notifications.add(msg),
      );
      expect(notifications, ['#ACK#SOR330011#1#CRC_ERROR']);
      expect(inboundReceived, isEmpty);

      // Valid chunked frame delivers once and emits BACKEND_DELIVERED
      notifications.clear();
      final frames = SorynthBleProtocol.buildChunkFrames(
        'SOR330011',
        jsonEncode(queued.first.toLoRaPayload()),
        maxChunkBytes: 60,
      );
      expect(frames.length, greaterThan(1));
      for (final frame in frames) {
        await peripheral.handleIncomingFrame(
          peerAddress: 'AA:BB:CC:DD:EE:01',
          rawFrame: frame,
          sendNotify: (msg) async => notifications.add(msg),
        );
      }

      expect(inboundReceived.length, 1);
      expect(inboundReceived.first.emergencyId, 'SOR330011');
      expect(inboundReceived.first.hopCount, 2);
      expect(inboundReceived.first.relayPath, contains('PH_DEST'));
      expect(
        notifications.any((n) => n.contains('#ACK#SOR330011#BACKEND_DELIVERED#OK#PH_DEST#2')),
        isTrue,
      );

      // Duplicate retransmission short-circuits without invoking callback again
      notifications.clear();
      await peripheral.handleIncomingFrame(
        peerAddress: 'AA:BB:CC:DD:EE:01',
        rawFrame: frames.first,
        sendNotify: (msg) async => notifications.add(msg),
      );
      expect(inboundReceived.length, 1);
      expect(
        notifications.any((n) => n.contains('#ACK#SOR330011#BACKEND_DELIVERED#OK#PH_DEST')),
        isTrue,
      );

      // #RELAY_SYNC and #RELAY_ACK# flow
      delivered = false;
      notifications.clear();
      await peripheral.handleIncomingFrame(
        peerAddress: 'AA:BB:CC:DD:EE:02',
        rawFrame: '#RELAY_SYNC',
        sendNotify: (msg) async => notifications.add(msg),
      );
      expect(
        notifications.any((n) => n.contains('#RELAY#SOR330011#') || n.contains('#RPART#SOR330011#')),
        isTrue,
      );

      delivered = true;
      notifications.clear();
      await peripheral.handleIncomingFrame(
        peerAddress: 'AA:BB:CC:DD:EE:02',
        rawFrame: '#RELAY_ACK#SOR330011#OK',
        sendNotify: (msg) async => notifications.add(msg),
      );
      expect(ackedIds, ['SOR330011']);
      expect(notifications, contains('#RELAY_EMPTY'));
    });
  });

  group('OfflineStorageService DTN transit queue, dedup ledger & fault tolerance', () {
    test('Maintains peer ID, relay transit queue, delivered ledger and ignores corrupt JSON entries', () async {
      final valid = _sampleEmergency(id: 'SOR112233');
      SharedPreferences.setMockInitialValues({
        AppConstants.keyPendingEmergencies: [
          '{CORRUPT_JSON',
          jsonEncode(valid.toJson()),
        ],
      });
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);

      final peerId1 = storage.getOrCreatePeerNodeId();
      final peerId2 = storage.getOrCreatePeerNodeId();
      expect(peerId1, startsWith('PH_'));
      expect(peerId2, peerId1);

      // Corrupt entry skipped safely
      final pending = storage.getPendingEmergencies();
      expect(pending.length, 1);
      expect(pending.first.emergencyId, 'SOR112233');

      final transit = _sampleEmergency(
        id: 'SOR445566',
        hopCount: 2,
        relayPath: const ['PH_ORIGIN', 'PH_MID'],
      );
      await storage.saveRelayTransitItem(transit);
      expect(storage.getRelayTransitQueue().map((e) => e.emergencyId), ['SOR445566']);

      await storage.markEmergencyIdDelivered('SOR445566');
      expect(storage.isEmergencyMarkedDelivered('SOR445566'), isTrue);
      expect(storage.getRelayTransitQueue(), isEmpty);
    });
  });

  group('EmergencyRepository end-to-end store-carry-forward', () {
    test('Queues inbound BLE SOS when offline and uploads once internet returns', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final connectivity = _ConfigurableMockConnectivity(online: false);
      final supabase = _ConfigurableMockSupabase();
      final ble = _MeshPeerBleMock();

      final repo = EmergencyRepository(
        supabaseService: supabase,
        bluetoothService: ble,
        connectivityService: connectivity,
        storageService: storage,
      );
      addTearDown(repo.dispose);

      // Step 1: Receive inbound SOS from offline neighbor while this phone is ALSO offline
      final inboundSos = _sampleEmergency(
        id: 'SOR909090',
        hopCount: 1,
        relayPath: const ['PH_VICTIM'],
      );
      final ackOffline = await repo.handleInboundBleMeshEmergency(inboundSos);
      expect(ackOffline.backendDelivered, isFalse);
      expect(storage.getRelayTransitQueue().length, 1);
      expect(
        storage.getRelayTransitQueue().first.relayPath,
        containsAll(['PH_VICTIM', repo.localPeerNodeId]),
      );

      // Step 2: Internet returns -> transit queue syncs to Supabase and deduplicates
      connectivity.online = true;
      final syncedCount = await repo.syncRelayTransitQueue();
      expect(syncedCount, 1);
      expect(supabase.submittedIds, ['SOR909090']);
      expect(storage.isEmergencyMarkedDelivered('SOR909090'), isTrue);
      expect(storage.getRelayTransitQueue(), isEmpty);

      // Step 3: Duplicate re-delivery is rejected cleanly
      final ackDup = await repo.handleInboundBleMeshEmergency(inboundSos);
      expect(ackDup.backendDelivered, isTrue);
      expect(supabase.submittedIds.length, 1);
    });

    test('Offline auto-retry forwards queued local SOS over BLE to discovered peer', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final connectivity = _ConfigurableMockConnectivity(online: false);
      final supabase = _ConfigurableMockSupabase();
      final ble = _MeshPeerBleMock()
        ..nextResultStatus = EmergencyStatus.uploadedToServer;

      final queuedLocal = _sampleEmergency(id: 'SOR606060');
      await storage.saveEmergency(queuedLocal);

      final repo = EmergencyRepository(
        supabaseService: supabase,
        bluetoothService: ble,
        connectivityService: connectivity,
        storageService: storage,
      );
      addTearDown(repo.dispose);

      final forwarded = await repo.forwardOfflineEmergenciesOverBle();
      expect(forwarded, 1);
      expect(ble.transmittedIds, ['SOR606060']);
      expect(storage.isEmergencyMarkedDelivered('SOR606060'), isTrue);
      expect(
        storage.getEmergencyById('SOR606060')?.status,
        EmergencyStatus.uploadedToServer,
      );
    });

    test('Back-to-back multi-message BLE forwarding sends all queued alerts in one session', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final connectivity = _ConfigurableMockConnectivity(online: false);
      final supabase = _ConfigurableMockSupabase();
      final ble = _MeshPeerBleMock()
        ..nextResultStatus = EmergencyStatus.relayReceived;

      await storage.saveEmergency(_sampleEmergency(id: 'SOR100001'));
      await storage.saveEmergency(_sampleEmergency(id: 'SOR100002'));
      await storage.saveRelayTransitItem(_sampleEmergency(
        id: 'SOR100003',
        hopCount: 1,
        relayPath: const ['PH_SRC'],
      ));

      final repo = EmergencyRepository(
        supabaseService: supabase,
        bluetoothService: ble,
        connectivityService: connectivity,
        storageService: storage,
      );
      addTearDown(repo.dispose);

      final forwarded = await repo.forwardOfflineEmergenciesOverBle();
      expect(forwarded, 3);
      expect(ble.transmittedIds, hasLength(3));
      expect(ble.transmittedIds, containsAll(['SOR100001', 'SOR100002', 'SOR100003']));
      expect(ble.scanCalls, 1);
      expect(ble.disconnectCalls, 1);
    });

    test('Dispatch Step 1 and inbound relay recover real coordinates when caller started at 0,0', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final connectivity = _ConfigurableMockConnectivity(online: false);
      final supabase = _ConfigurableMockSupabase();
      final ble = _MeshPeerBleMock();
      final gps = _ConfigurableMockGps();

      final repo = EmergencyRepository(
        supabaseService: supabase,
        bluetoothService: ble,
        connectivityService: connectivity,
        storageService: storage,
        gpsService: gps,
      );
      addTearDown(repo.dispose);

      // 1. Inbound packet with (0, 0) adopts nearby peer cached GPS (>50m accuracy)
      final noCoordPacket = EmergencyModel(
        emergencyId: 'SOR888001',
        personId: 'GUEST_NOGPS',
        personName: 'Indoor Victim',
        latitude: 0.0,
        longitude: 0.0,
        emergencyType: EmergencyType.medical,
        message: 'Trapped indoors',
        communicationMethod: CommunicationMethod.bluetoothLora,
        status: EmergencyStatus.queuedLocally,
        timestamp: DateTime.utc(2026, 12, 5, 9, 0),
        isGuest: true,
      );
      await repo.handleInboundBleMeshEmergency(noCoordPacket);
      final savedTransit = storage.getRelayTransitQueue().first;
      expect(savedTransit.latitude, closeTo(12.9141, 0.0001));
      expect(savedTransit.longitude, closeTo(74.8560, 0.0001));
      expect(savedTransit.accuracy, greaterThanOrEqualTo(50.0));

      // 2. Dispatch Step 1 locks real GPS if EmergencyModel initialized at (0, 0)
      EmergencyModel? latestUpdated;
      await repo
          .dispatchEmergency(
            emergency: noCoordPacket.copyWith(emergencyId: 'SOR888002'),
            onEmergencyUpdated: (u) => latestUpdated = u,
          )
          .drain<void>();
      expect(latestUpdated, isNotNull);
      expect(latestUpdated!.latitude, closeTo(12.9141, 0.0001));
      expect(latestUpdated!.longitude, closeTo(74.8560, 0.0001));
    });
  });
}
