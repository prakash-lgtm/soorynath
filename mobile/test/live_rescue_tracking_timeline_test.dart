import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sorynth/core/constants/app_constants.dart';
import 'package:sorynth/core/providers/app_providers.dart';
import 'package:sorynth/data/models/emergency_model.dart';
import 'package:sorynth/data/repositories/emergency_repository.dart';
import 'package:sorynth/data/services/offline_storage_service.dart';
import 'package:sorynth/features/tracking/sos_active_screen.dart';
import 'package:sorynth/features/tracking/widgets/rescue_tracking_timeline.dart';
import 'active_sos_lifecycle_test.dart';

EmergencyModel _makeEmergency({
  String id = 'SOR100200',
  EmergencyStatus status = EmergencyStatus.uploadedToServer,
  String? assignedTeam,
  DateTime? acknowledgedAt,
  DateTime? resolvedAt,
}) {
  return EmergencyModel(
    emergencyId: id,
    personId: 'user_1',
    personName: 'Test Citizen',
    latitude: 12.9716,
    longitude: 77.5946,
    accuracy: 12.0,
    emergencyType: EmergencyType.medical,
    communicationMethod: CommunicationMethod.internet,
    status: status,
    timestamp: DateTime.utc(2026, 12, 26, 10, 0, 0),
    assignedTeam: assignedTeam,
    acknowledgedAt: acknowledgedAt,
    resolvedAt: resolvedAt,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late SharedPreferences prefs;
  late OfflineStorageService storage;
  late EmergencyRepository repo;
  late MockLifecycleSupabaseService supabase;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    prefs = await SharedPreferences.getInstance();
    storage = OfflineStorageService(prefs);
    supabase = MockLifecycleSupabaseService();
    repo = EmergencyRepository(
      storageService: storage,
      supabaseService: supabase,
      bluetoothService: MockLifecycleBluetoothService(),
      connectivityService: MockLifecycleConnectivityService(hasInternet: true),
    );
  });

  tearDown(() {
    repo.dispose();
  });

  group('buildRescueTimelineSteps', () {
    test('DELIVERED marks SOS Request Sent completed and Department Accepted current', () {
      final steps = buildRescueTimelineSteps(
        _makeEmergency(status: EmergencyStatus.uploadedToServer),
      );

      expect(steps.map((s) => s.title).toList(), [
        'SOS Request Sent',
        'Department Accepted',
        'Rescue Team Dispatched',
        'Emergency Resolved',
      ]);
      expect(steps[0].state, TimelineStepState.completed);
      expect(steps[1].state, TimelineStepState.current);
      expect(steps[2].state, TimelineStepState.upcoming);
      expect(steps[3].state, TimelineStepState.upcoming);
    });

    test('ACKNOWLEDGED without assignedTeam omits Rescue Team Assigned and Team Arrived', () {
      final ackTime = DateTime.utc(2026, 12, 26, 10, 5, 0);
      final steps = buildRescueTimelineSteps(
        _makeEmergency(
          status: EmergencyStatus.rescueTeamAcknowledged,
          acknowledgedAt: ackTime,
        ),
      );

      expect(steps.any((s) => s.title == 'Rescue Team Assigned'), isFalse);
      expect(steps.any((s) => s.title == 'Team Arrived'), isFalse);
      expect(steps[1].title, 'Department Accepted');
      expect(steps[1].state, TimelineStepState.completed);
      expect(steps[1].timestamp, ackTime);
      expect(steps[2].title, 'Rescue Team Dispatched');
      expect(steps[2].state, TimelineStepState.current);
    });

    test('ACKNOWLEDGED with real assignedTeam shows Rescue Team Assigned as current', () {
      final steps = buildRescueTimelineSteps(
        _makeEmergency(
          status: EmergencyStatus.rescueTeamAcknowledged,
          assignedTeam: 'Fire Unit Alpha',
          acknowledgedAt: DateTime.utc(2026, 12, 26, 10, 5, 0),
        ),
      );

      expect(steps.map((s) => s.title).toList(), [
        'SOS Request Sent',
        'Department Accepted',
        'Rescue Team Assigned',
        'Rescue Team Dispatched',
        'Emergency Resolved',
      ]);
      expect(steps[2].state, TimelineStepState.current);
      expect(steps[2].description, contains('Fire Unit Alpha'));
      expect(steps[3].state, TimelineStepState.upcoming);
    });

    test('IN_ACTION with assignedTeam marks Rescue Team Dispatched current', () {
      final steps = buildRescueTimelineSteps(
        _makeEmergency(
          status: EmergencyStatus.inAction,
          assignedTeam: 'Medical Team 2',
        ),
      );

      expect(steps[2].title, 'Rescue Team Assigned');
      expect(steps[2].state, TimelineStepState.completed);
      expect(steps[3].title, 'Rescue Team Dispatched');
      expect(steps[3].state, TimelineStepState.current);
      expect(steps[4].title, 'Emergency Resolved');
      expect(steps[4].state, TimelineStepState.upcoming);
    });

    test('RESOLVED marks all steps completed with resolvedAt timestamp', () {
      final resolvedAt = DateTime.utc(2026, 12, 26, 10, 30, 0);
      final steps = buildRescueTimelineSteps(
        _makeEmergency(
          status: EmergencyStatus.resolved,
          acknowledgedAt: DateTime.utc(2026, 12, 26, 10, 5, 0),
          resolvedAt: resolvedAt,
        ),
      );

      expect(steps.every((s) => s.state == TimelineStepState.completed), isTrue);
      expect(steps.last.title, 'Emergency Resolved');
      expect(steps.last.timestamp, resolvedAt);
    });

    test('CANCELLED produces terminal Emergency Cancelled step', () {
      final steps = buildRescueTimelineSteps(
        _makeEmergency(status: EmergencyStatus.cancelled),
      );

      expect(steps.last.title, 'Emergency Cancelled');
      expect(steps.last.state, TimelineStepState.cancelled);
    });
  });

  group('RESOLVED / CANCELLED terminal lifecycle guards', () {
    test('saving RESOLVED clears active_emergency_id and blocks stale non-terminal overwrite', () async {
      final delivered = _makeEmergency(status: EmergencyStatus.uploadedToServer);
      await storage.saveEmergency(delivered);
      await storage.saveActiveEmergencyId(delivered.emergencyId);

      final resolved = _makeEmergency(
        status: EmergencyStatus.resolved,
        resolvedAt: DateTime.utc(2026, 12, 26, 10, 30, 0),
      );
      await storage.saveEmergency(resolved);

      expect(storage.getActiveEmergencyId(), isNull);
      expect(storage.getEmergencyById(delivered.emergencyId)?.status,
          EmergencyStatus.resolved);

      // Stale poll or offline sync tries to overwrite with DELIVERED or QUEUED_LOCALLY
      await storage.saveEmergency(delivered);
      await storage.updateEmergencyStatus(
        delivered.emergencyId,
        EmergencyStatus.queuedLocally,
      );

      expect(storage.getEmergencyById(delivered.emergencyId)?.status,
          EmergencyStatus.resolved);
      expect(storage.getActiveEmergencyId(), isNull);
      expect(storage.getPendingEmergencies(), isEmpty);
    });

    test('CANCELLED cannot be regressed to active status by stale update', () async {
      final cancelled = _makeEmergency(status: EmergencyStatus.cancelled);
      await storage.saveEmergency(cancelled);
      await storage.updateEmergencyStatus(
        cancelled.emergencyId,
        EmergencyStatus.inAction,
      );

      expect(storage.getEmergencyById(cancelled.emergencyId)?.status,
          EmergencyStatus.cancelled);
    });
  });

  group('SosActiveScreen Live Rescue Tracking UI', () {
    Widget buildTestApp(EmergencyModel emergency) {
      return ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          offlineStorageServiceProvider.overrideWithValue(storage),
          supabaseServiceProvider.overrideWithValue(supabase),
          emergencyRepositoryProvider.overrideWithValue(repo),
        ],
        child: MaterialApp(
          home: SosActiveScreen(initialEmergency: emergency),
        ),
      );
    }

    testWidgets('active SOS renders Live Rescue Tracking timeline and Stand Down button',
        (tester) async {
      final em = _makeEmergency(status: EmergencyStatus.inAction);
      await storage.saveEmergency(em);
      await storage.saveActiveEmergencyId(em.emergencyId);

      await tester.pumpWidget(buildTestApp(em));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Active SOS: ${em.emergencyId}'), findsOneWidget);
      expect(find.text('Live Rescue Tracking'), findsOneWidget);
      expect(find.text('Rescue Team Dispatched'), findsOneWidget);
      expect(find.text('I Am Safe • Stand Down SOS'), findsOneWidget);
    });

    testWidgets('RESOLVED SOS hides Stand Down button and shows Resolved banner in read-only mode',
        (tester) async {
      final em = _makeEmergency(
        status: EmergencyStatus.resolved,
        acknowledgedAt: DateTime.utc(2026, 12, 26, 10, 5, 0),
        resolvedAt: DateTime.utc(2026, 12, 26, 10, 30, 0),
      );
      await storage.saveEmergency(em);

      await tester.pumpWidget(buildTestApp(em));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Resolved SOS: ${em.emergencyId}'), findsOneWidget);
      expect(find.text('Live Rescue Tracking'), findsOneWidget);
      expect(find.text('Emergency Resolved'), findsWidgets);
      expect(find.text('I Am Safe • Stand Down SOS'), findsNothing);
      expect(storage.getActiveEmergencyId(), isNull);
    });

    testWidgets('CANCELLED SOS hides Stand Down button and shows Cancelled banner',
        (tester) async {
      final em = _makeEmergency(status: EmergencyStatus.cancelled);
      await storage.saveEmergency(em);

      await tester.pumpWidget(buildTestApp(em));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Cancelled SOS: ${em.emergencyId}'), findsOneWidget);
      expect(find.text('SOS Alert Cancelled'), findsOneWidget);
      expect(find.text('I Am Safe • Stand Down SOS'), findsNothing);
      expect(storage.getActiveEmergencyId(), isNull);
    });
  });
}
