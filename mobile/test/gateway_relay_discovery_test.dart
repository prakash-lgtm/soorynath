import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sorynth/core/constants/app_constants.dart';
import 'package:sorynth/core/providers/app_providers.dart';
import 'package:sorynth/data/models/emergency_model.dart';
import 'package:sorynth/data/repositories/emergency_repository.dart';
import 'package:sorynth/data/services/bluetooth_service.dart';
import 'package:sorynth/data/services/connectivity_service.dart';
import 'package:sorynth/data/services/offline_storage_service.dart';
import 'package:sorynth/data/services/supabase_service.dart';
import 'package:sorynth/shared/widgets/gateway_relay_bar.dart';

class _OfflineMockConnectivity extends ConnectivityService {
  _OfflineMockConnectivity() : super(initialize: false);

  @override
  Future<bool> checkActualInternetReachability() async => false;
}

class _BackToBackBleMock implements BluetoothService {
  final _controller = StreamController<BleTelemetry>.broadcast();
  BleTelemetry _telemetry = const BleTelemetry(
    status: BleConnectionStatus.disconnected,
    isSimulated: false,
  );
  int transmitCount = 0;
  int disconnectCalls = 0;
  final List<String> sentIds = [];

  @override
  BleTelemetry get currentTelemetry => _telemetry;

  @override
  Stream<BleTelemetry> get telemetryStream => _controller.stream;

  @override
  bool get isSimulated => false;

  @override
  String get modeLabel => 'MOCK BLE';

  @override
  Future<bool> isBluetoothSupportedAndEnabled() async => true;

  @override
  Future<void> startScan({Duration timeout = const Duration(seconds: 6)}) async {
    _telemetry = _telemetry.copyWith(
      status: BleConnectionStatus.connected,
      deviceName: 'SORYNTH-NODE1',
    );
  }

  @override
  Future<void> stopScan() async {}

  @override
  Future<bool> connectToNode(String deviceId) async => true;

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
    transmitCount++;
    sentIds.add(emergency.emergencyId);
    // First SOS takes longer; second SOS supersedes it cleanly.
    await Future.delayed(Duration(milliseconds: transmitCount == 1 ? 180 : 40));
    return BleTransmissionResult(
      isSuccess: true,
      emergencyId: emergency.emergencyId,
      finalStatus: EmergencyStatus.gatewayReceived,
      hopCount: 1,
      relayNodes: const ['GW_9B20'],
      isSimulated: false,
      message: 'Verified LoRa reception confirmed by GW_9B20.',
    );
  }

  @override
  void dispose() {
    _controller.close();
  }
}

class _RelayMockConnectivity extends ConnectivityService {
  _RelayMockConnectivity() : super(initialize: false);

  @override
  Future<bool> checkActualInternetReachability() async => true;
}

class _RelayMockBluetooth implements BluetoothService {
  final _controller = StreamController<BleTelemetry>.broadcast();
  final _telemetry = const BleTelemetry(
    status: BleConnectionStatus.disconnected,
    isSimulated: true,
  );

  @override
  BleTelemetry get currentTelemetry => _telemetry;

  @override
  Stream<BleTelemetry> get telemetryStream => _controller.stream;

  @override
  bool get isSimulated => true;

  @override
  String get modeLabel => 'TEST';

  @override
  Future<bool> isBluetoothSupportedAndEnabled() async => false;

  @override
  Future<void> startScan({Duration timeout = const Duration(seconds: 4)}) async {}

  @override
  Future<void> stopScan() async {}

  @override
  Future<bool> connectToNode(String deviceId) async => false;

  @override
  Future<void> disconnect() async {}

  @override
  Future<BleTransmissionResult> transmitEmergencyPacket(
    EmergencyModel emergency, {
    void Function(String progressStep)? onProgress,
  }) async {
    return BleTransmissionResult(
      isSuccess: false,
      emergencyId: emergency.emergencyId,
      finalStatus: EmergencyStatus.queuedLocally,
      isSimulated: true,
      message: 'mock',
    );
  }

  @override
  void dispose() {
    _controller.close();
  }
}

class _RelayMockSupabase extends SupabaseService {
  @override
  bool get isConfigured => false;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Node 2 Gateway BLE discovery & relay bar', () {
    test('Matches Gateway by advName, platformName, or 0xFFFF "GW" manufacturer tag', () {
      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: 'SORYNTH-GW-NODE2',
        ),
        isTrue,
      );

      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: '',
          platformName: 'SORYNTH-RL_01',
        ),
        isTrue,
      );

      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: '',
          manufacturerData: const {
            0xFFFF: [0x47, 0x57],
          },
          serviceUuidStrings: const [AppConstants.esp32ServiceUuid],
        ),
        isTrue,
      );
    });

    test('Never misidentifies SORYNTH-NODE1 victim transmitter as Gateway', () {
      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: 'SORYNTH-NODE1',
          serviceUuidStrings: const [AppConstants.esp32ServiceUuid],
        ),
        isFalse,
      );

      // Even before scan-response arrives (empty name), Node 1 service UUID alone
      // without the 0xFFFF "GW" manufacturer tag must NOT match as Gateway.
      expect(
        FlutterBluePlusBluetoothService.isRelayBridgeAdvertisement(
          advertisedName: '',
          platformName: '',
          manufacturerData: const {},
          serviceUuidStrings: const [AppConstants.esp32ServiceUuid],
        ),
        isFalse,
      );
    });

    testWidgets('GatewayRelayBar renders cleanly and triggers scan on tap', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final repo = EmergencyRepository(
        supabaseService: _RelayMockSupabase(),
        bluetoothService: _RelayMockBluetooth(),
        connectivityService: _RelayMockConnectivity(),
        storageService: storage,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            sharedPreferencesProvider.overrideWithValue(prefs),
            offlineStorageServiceProvider.overrideWithValue(storage),
            emergencyRepositoryProvider.overrideWithValue(repo),
          ],
          child: const MaterialApp(
            home: Scaffold(
              body: Padding(
                padding: EdgeInsets.all(16),
                child: GatewayRelayBar(),
              ),
            ),
          ),
        ),
      );

      expect(find.text('Nearby LoRa Gateway Relay'), findsOneWidget);
      expect(find.text('Relay Now'), findsOneWidget);

      await tester.tap(find.text('Relay Now'));
      await tester.pumpAndSettle();

      expect(
        find.text('No queued SOS fetched (ensure Gateway in range & online)'),
        findsOneWidget,
      );
      repo.dispose();
    });

    test('Back-to-back offline BLE SOS transmissions isolate epoch cleanup cleanly', () async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final storage = OfflineStorageService(prefs);
      final ble = _BackToBackBleMock();
      final repo = EmergencyRepository(
        supabaseService: _RelayMockSupabase(),
        bluetoothService: ble,
        connectivityService: _OfflineMockConnectivity(),
        storageService: storage,
      );

      EmergencyModel makeSos(String id) => EmergencyModel(
            emergencyId: id,
            personId: 'GUEST_1',
            personName: 'Civilian',
            latitude: 12.55,
            longitude: 75.38,
            emergencyType: EmergencyType.medical,
            message: 'Back to back test $id',
            communicationMethod: CommunicationMethod.internet,
            status: EmergencyStatus.pending,
            timestamp: DateTime.now(),
            isGuest: true,
          );

      final updates = <EmergencyModel>[];
      // Send SOS #1 and #2 sequentially back-to-back over offline BLE.
      await repo
          .dispatchEmergency(
            emergency: makeSos('SOR100001'),
            onEmergencyUpdated: updates.add,
          )
          .drain<void>();
      await repo
          .dispatchEmergency(
            emergency: makeSos('SOR100002'),
            onEmergencyUpdated: updates.add,
          )
          .drain<void>();

      expect(ble.sentIds, ['SOR100001', 'SOR100002']);
      expect(repo.getEmergency('SOR100001')?.status, EmergencyStatus.gatewayReceived);
      expect(repo.getEmergency('SOR100002')?.status, EmergencyStatus.gatewayReceived);

      // Now abort an in-flight SOS #3 and start SOS #4 right away.
      final sub3 = repo
          .dispatchEmergency(
            emergency: makeSos('SOR100003'),
            onEmergencyUpdated: updates.add,
          )
          .listen((_) {});
      await Future.delayed(const Duration(milliseconds: 20));
      await repo.abortActiveDispatch();
      await sub3.cancel();

      await repo
          .dispatchEmergency(
            emergency: makeSos('SOR100004'),
            onEmergencyUpdated: updates.add,
          )
          .drain<void>();

      expect(repo.getEmergency('SOR100004')?.status, EmergencyStatus.gatewayReceived);
      repo.dispose();
    });
  });
}
