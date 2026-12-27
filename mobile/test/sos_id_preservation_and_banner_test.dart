import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sorynth/core/constants/app_constants.dart';
import 'package:sorynth/core/providers/app_providers.dart';
import 'package:sorynth/core/routing/app_router.dart';
import 'package:sorynth/data/models/emergency_model.dart';
import 'package:sorynth/data/repositories/emergency_repository.dart';
import 'package:sorynth/data/services/offline_storage_service.dart';
import 'package:sorynth/features/home/home_screen.dart';
import 'active_sos_lifecycle_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late SharedPreferences prefs;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    prefs = await SharedPreferences.getInstance();
  });

  group('FIX 1: Emergency ID Preservation', () {
    test('preserves SOR emergency_code over emergency_id UUID and stores backendId', () {
      const uuid = '27064819-c5c5-4cc0-a478-2f504e726146';
      const sorCode = 'SOR897912';

      final model = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': uuid,
        'emergency_code': sorCode,
        'emergency_type': 'FIRE',
        'status': 'DELIVERED',
        'latitude': 12.9716,
        'longitude': 77.5946,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T10:31:48.743082Z',
      });

      expect(model.emergencyId, equals(sorCode));
      expect(model.backendId, equals(uuid));
      expect(model.status, equals(EmergencyStatus.uploadedToServer));
    });

    test('3+ repeated status polls preserve the exact same SOR code', () {
      const uuid = '27064819-c5c5-4cc0-a478-2f504e726146';
      const sorCode = 'SOR897912';
      final pollStatuses = ['DELIVERED', 'ACKNOWLEDGED', 'IN_ACTION', 'RESOLVED'];

      var current = EmergencyModel(
        emergencyId: sorCode,
        personId: 'guest_1',
        personName: 'Guest User',
        latitude: 12.9716,
        longitude: 77.5946,
        emergencyType: EmergencyType.fire,
        communicationMethod: CommunicationMethod.internet,
        status: EmergencyStatus.uploadedToServer,
        timestamp: DateTime.utc(2026, 12, 26, 10, 31, 48),
        isGuest: true,
      );

      for (final st in pollStatuses) {
        final polled = EmergencyModel.fromJson({
          'found': true,
          'emergency_id': uuid,
          'emergency_code': current.emergencyId,
          'emergency_type': 'FIRE',
          'status': st,
          'latitude': 12.9716,
          'longitude': 77.5946,
          'communication_method': 'INTERNET',
          'created_at': '2026-12-26T10:31:48.743082Z',
        });
        current = polled;
        expect(current.emergencyId, equals(sorCode));
        expect(current.backendId, equals(uuid));
      }

      expect(current.status, equals(EmergencyStatus.resolved));
    });

    test('toJson and fromJson round-trip preserves both emergencyId and backendId', () {
      const uuid = '27064819-c5c5-4cc0-a478-2f504e726146';
      const sorCode = 'SOR656376';

      final original = EmergencyModel(
        emergencyId: sorCode,
        backendId: uuid,
        personId: 'user-123',
        personName: 'Citizen One',
        latitude: 12.7802,
        longitude: 75.5108,
        emergencyType: EmergencyType.naturalDisaster,
        communicationMethod: CommunicationMethod.internet,
        status: EmergencyStatus.rescueTeamAcknowledged,
        timestamp: DateTime.utc(2026, 12, 26, 3, 0, 8),
        isGuest: false,
      );

      final roundTripped = EmergencyModel.fromJson(original.toJson());
      expect(roundTripped.emergencyId, equals(sorCode));
      expect(roundTripped.backendId, equals(uuid));
      expect(roundTripped.isGuest, isFalse);
      expect(roundTripped.personId, equals('user-123'));
      expect(roundTripped.status, equals(EmergencyStatus.rescueTeamAcknowledged));
    });
  });

  group('FIX 2: Active SOS Banner Visibility & Deduplication', () {
    EmergencyModel makeModel(String id, EmergencyStatus status, {bool isGuest = false}) {
      return EmergencyModel(
        emergencyId: id,
        personId: isGuest ? 'GUEST' : 'user-1',
        personName: isGuest ? 'Guest' : 'Citizen',
        latitude: 12.9716,
        longitude: 77.5946,
        emergencyType: EmergencyType.medical,
        communicationMethod: CommunicationMethod.internet,
        status: status,
        timestamp: DateTime.now(),
        isGuest: isGuest,
      );
    }

    Widget buildHome(EmergencyRepository repo) {
      final router = GoRouter(
        initialLocation: AppRoutes.home,
        routes: [
          GoRoute(path: AppRoutes.home, builder: (_, __) => const HomeScreen()),
          GoRoute(
            path: AppRoutes.sosActive,
            builder: (_, state) {
              final em = state.extra as EmergencyModel?;
              return Scaffold(body: Text('Tracking: ${em?.emergencyId ?? ''}'));
            },
          ),
          GoRoute(path: AppRoutes.history, builder: (_, __) => const Scaffold()),
          GoRoute(path: AppRoutes.profile, builder: (_, __) => const Scaffold()),
          GoRoute(path: AppRoutes.emergencyTypes, builder: (_, __) => const Scaffold()),
        ],
      );
      return ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          emergencyRepositoryProvider.overrideWithValue(repo),
        ],
        child: MaterialApp.router(routerConfig: router),
      );
    }

    test('DELIVERED, ACKNOWLEDGED, and IN_ACTION are active; RESOLVED and CANCELLED are inactive', () {
      expect(makeModel('SOR1', EmergencyStatus.uploadedToServer).isGenuinelyActive, isTrue);
      expect(makeModel('SOR2', EmergencyStatus.rescueTeamAcknowledged).isGenuinelyActive, isTrue);
      expect(makeModel('SOR3', EmergencyStatus.inAction).isGenuinelyActive, isTrue);
      expect(makeModel('SOR4', EmergencyStatus.resolved).isGenuinelyActive, isFalse);
      expect(makeModel('SOR5', EmergencyStatus.cancelled).isGenuinelyActive, isFalse);
    });

    testWidgets('DELIVERED SOS displays single active banner and navigates to SosActiveScreen',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(800, 1200);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final storage = OfflineStorageService(prefs);
      await storage.saveEmergency(makeModel('SOR897912', EmergencyStatus.uploadedToServer, isGuest: true));
      await storage.saveEmergency(makeModel('SOR897911', EmergencyStatus.uploadedToServer));
      await storage.saveActiveEmergencyId('SOR897912');

      final repo = EmergencyRepository(
        storageService: storage,
        supabaseService: MockLifecycleSupabaseService(),
        connectivityService: MockLifecycleConnectivityService(hasInternet: false),
        bluetoothService: MockLifecycleBluetoothService(),
      );

      await tester.pumpWidget(buildHome(repo));
      await tester.pumpAndSettle();

      // Only one active SOS banner rendered (no duplicate banners)
      expect(find.textContaining('ACTIVE SOS:'), findsOneWidget);
      expect(find.text('ACTIVE SOS: SOR897912'), findsOneWidget);

      await tester.tap(find.text('ACTIVE SOS: SOR897912'));
      await tester.pumpAndSettle();
      expect(find.text('Tracking: SOR897912'), findsOneWidget);
    });

    testWidgets('CANCELLED SOS does not appear as active banner', (WidgetTester tester) async {
      tester.view.physicalSize = const Size(800, 1200);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final storage = OfflineStorageService(prefs);
      await storage.saveEmergency(makeModel('SOR555000', EmergencyStatus.cancelled));

      final repo = EmergencyRepository(
        storageService: storage,
        supabaseService: MockLifecycleSupabaseService(),
        connectivityService: MockLifecycleConnectivityService(hasInternet: false),
        bluetoothService: MockLifecycleBluetoothService(),
      );

      await tester.pumpWidget(buildHome(repo));
      await tester.pumpAndSettle();

      expect(find.textContaining('ACTIVE SOS:'), findsNothing);
    });
  });
}
