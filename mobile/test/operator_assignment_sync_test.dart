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

class _AssignmentPollingSupabaseService extends MockLifecycleSupabaseService {
  EmergencyModel? nextStatusResponse;
  final List<String> queriedCodes = [];

  @override
  Future<EmergencyModel?> getEmergencyStatus(String emergencyCode) async {
    queriedCodes.add(emergencyCode);
    return nextStatusResponse;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late SharedPreferences prefs;
  late OfflineStorageService storage;
  late _AssignmentPollingSupabaseService supabase;
  late EmergencyRepository repo;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    prefs = await SharedPreferences.getInstance();
    storage = OfflineStorageService(prefs);
    supabase = _AssignmentPollingSupabaseService();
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

  group('EmergencyModel assignment parsing', () {
    test('1. parses operator assignment and preserves SOR code over UUID', () {
      const uuid = '82657562-ff67-4371-af48-21e0f0440d39';
      const sorCode = 'SOR244216';

      final model = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': uuid,
        'emergency_code': sorCode,
        'emergency_type': 'ACCIDENT',
        'status': 'ACKNOWLEDGED',
        'latitude': 12.7802241,
        'longitude': 75.5107364,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.659433Z',
        'acknowledged_at': '2026-12-27T04:40:00.000Z',
        'assigned_team': null,
        'assigned_operator_name': 'Officer Vikram Rao',
        'assigned_department': null,
        'assignment_state': 'MANUAL_OVERRIDE',
        'assigned_at': '2026-12-27T04:41:00.000Z',
      });

      expect(model.emergencyId, sorCode);
      expect(model.backendId, uuid);
      expect(model.assignedTeam, 'Officer Vikram Rao');
      expect(model.assignedOperatorName, 'Officer Vikram Rao');
      expect(model.assignmentState, 'MANUAL_OVERRIDE');
      expect(model.assignedAt, DateTime.utc(2026, 12, 27, 4, 41, 0));
    });

    test('2. parses department assignment and renders team + department in timeline', () {
      final model = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'ACKNOWLEDGED',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'assigned_team': 'Police Rapid Unit 1',
        'assigned_operator_name': 'Officer Vikram Rao',
        'assigned_department': 'Police Department',
        'assignment_state': 'MANUAL_OVERRIDE',
        'assigned_at': '2026-12-27T04:41:00.000Z',
      });

      expect(model.assignedTeam, 'Police Rapid Unit 1');
      expect(model.assignedDepartment, 'Police Department');

      final steps = buildRescueTimelineSteps(model);
      final assignedStep =
          steps.firstWhere((s) => s.title == 'Rescue Team Assigned');
      expect(assignedStep.description,
          'Assigned to Police Rapid Unit 1 (Police Department).');
      expect(assignedStep.timestamp, DateTime.utc(2026, 12, 27, 4, 41, 0));
    });

    test('3. handles null assignment fields without fabricating Rescue Team Assigned', () {
      final model = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'DELIVERED',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'assigned_team': null,
        'assigned_operator_name': null,
        'assigned_department': null,
        'assignment_state': null,
        'assigned_at': null,
      });

      expect(model.assignedTeam, isNull);
      expect(model.assignedOperatorName, isNull);
      expect(model.assignedDepartment, isNull);
      expect(model.assignmentState, isNull);
      expect(model.assignedAt, isNull);

      final steps = buildRescueTimelineSteps(model);
      expect(steps.any((s) => s.title == 'Rescue Team Assigned'), isFalse);
      expect(steps[0].state, TimelineStepState.completed);
      expect(steps[1].state, TimelineStepState.current);
      expect(steps[2].state, TimelineStepState.upcoming);
      expect(steps[3].state, TimelineStepState.upcoming);
    });

    test('3b. DELIVERED with MANUAL_OVERRIDE assignment marks Department Accepted COMPLETED and Rescue Team Assigned CURRENT (2/5)', () {
      final assignedAt = DateTime.utc(2026, 12, 27, 5, 12, 20);
      final model = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'DELIVERED',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'assigned_team': 'ToLiX',
        'assigned_operator_name': 'ToLiX',
        'assigned_department': 'Police',
        'assignment_state': 'MANUAL_OVERRIDE',
        'assigned_at': '2026-12-27T05:12:20Z',
      });

      final steps = buildRescueTimelineSteps(model);
      expect(steps.map((s) => s.title).toList(), [
        'SOS Request Sent',
        'Department Accepted',
        'Rescue Team Assigned',
        'Rescue Team Dispatched',
        'Emergency Resolved',
      ]);
      expect(steps[0].state, TimelineStepState.completed);
      expect(steps[1].state, TimelineStepState.completed);
      expect(steps[2].state, TimelineStepState.current);
      expect(steps[2].description, 'Assigned to ToLiX (Police).');
      expect(steps[2].timestamp, assignedAt);
      expect(steps[3].state, TimelineStepState.upcoming);
      expect(steps[4].state, TimelineStepState.upcoming);
    });

    test('3c. IN_ACTION and RESOLVED with assignment preserve progression (3/5 and 5/5)', () {
      final inAction = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'IN_ACTION',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'assigned_team': 'ToLiX',
        'assigned_department': 'Police',
      });
      final inActionSteps = buildRescueTimelineSteps(inAction);
      expect(inActionSteps[0].state, TimelineStepState.completed);
      expect(inActionSteps[1].state, TimelineStepState.completed);
      expect(inActionSteps[2].state, TimelineStepState.completed);
      expect(inActionSteps[3].state, TimelineStepState.current);
      expect(inActionSteps[4].state, TimelineStepState.upcoming);

      final resolved = inAction.copyWith(
        status: EmergencyStatus.resolved,
        resolvedAt: DateTime.utc(2026, 12, 27, 5, 30, 0),
      );
      final resolvedSteps = buildRescueTimelineSteps(resolved);
      expect(
        resolvedSteps.every((s) => s.state == TimelineStepState.completed),
        isTrue,
      );
    });
  });

  group('SosActiveScreen assignment & ACKNOWLEDGED polling', () {
    Widget buildTestApp(EmergencyModel initial) {
      return ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          offlineStorageServiceProvider.overrideWithValue(storage),
          supabaseServiceProvider.overrideWithValue(supabase),
          emergencyRepositoryProvider.overrideWithValue(repo),
        ],
        child: MaterialApp(
          home: SosActiveScreen(initialEmergency: initial),
        ),
      );
    }

    testWidgets('4 & 6. assignment update without status change refreshes UI and preserves SOR code',
        (tester) async {
      final initial = EmergencyModel(
        emergencyId: 'SOR244216',
        backendId: '82657562-ff67-4371-af48-21e0f0440d39',
        personId: 'guest_1',
        personName: 'Citizen Guest',
        latitude: 12.7802,
        longitude: 75.5107,
        emergencyType: EmergencyType.accident,
        communicationMethod: CommunicationMethod.internet,
        status: EmergencyStatus.rescueTeamAcknowledged,
        timestamp: DateTime.utc(2026, 12, 26, 19, 4, 4),
        acknowledgedAt: DateTime.utc(2026, 12, 27, 4, 40, 0),
      );
      await storage.saveEmergency(initial);
      await storage.saveActiveEmergencyId(initial.emergencyId);

      // Server returns same ACKNOWLEDGED status, now with operator + department assigned
      supabase.nextStatusResponse = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'ACKNOWLEDGED',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'acknowledged_at': '2026-12-27T04:40:00.000Z',
        'assigned_team': 'Officer Vikram Rao',
        'assigned_operator_name': 'Officer Vikram Rao',
        'assigned_department': 'Police Department',
        'assignment_state': 'MANUAL_OVERRIDE',
        'assigned_at': '2026-12-27T04:41:00.000Z',
      });

      await tester.pumpWidget(buildTestApp(initial));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Rescue Team Assigned'), findsNothing);

      // Trigger manual/periodic poll
      await tester.tap(find.byTooltip('Check Status Update'));
      await tester.pump(const Duration(milliseconds: 100));

      expect(supabase.queriedCodes, ['SOR244216']);
      expect(find.text('Rescue Team Assigned'), findsOneWidget);
      expect(
        find.text('Assigned to Officer Vikram Rao (Police Department).'),
        findsOneWidget,
      );
      expect(storage.getEmergencyById('SOR244216')?.assignedOperatorName,
          'Officer Vikram Rao');
    });

    testWidgets('5. existing DELIVERED -> ACKNOWLEDGED polling continues working',
        (tester) async {
      final initial = EmergencyModel(
        emergencyId: 'SOR244216',
        personId: 'guest_1',
        personName: 'Citizen Guest',
        latitude: 12.7802,
        longitude: 75.5107,
        emergencyType: EmergencyType.accident,
        communicationMethod: CommunicationMethod.internet,
        status: EmergencyStatus.uploadedToServer,
        timestamp: DateTime.utc(2026, 12, 26, 19, 4, 4),
      );
      await storage.saveEmergency(initial);
      await storage.saveActiveEmergencyId(initial.emergencyId);

      supabase.nextStatusResponse = EmergencyModel.fromJson({
        'found': true,
        'emergency_id': '82657562-ff67-4371-af48-21e0f0440d39',
        'emergency_code': 'SOR244216',
        'emergency_type': 'ACCIDENT',
        'status': 'ACKNOWLEDGED',
        'latitude': 12.7802,
        'longitude': 75.5107,
        'communication_method': 'INTERNET',
        'created_at': '2026-12-26T19:04:04.000Z',
        'acknowledged_at': '2026-12-27T04:40:00.000Z',
      });

      await tester.pumpWidget(buildTestApp(initial));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.byTooltip('Check Status Update'));
      await tester.pump(const Duration(milliseconds: 100));

      expect(supabase.queriedCodes, ['SOR244216']);
      expect(storage.getEmergencyById('SOR244216')?.status,
          EmergencyStatus.rescueTeamAcknowledged);
      expect(find.text('The response department has accepted your emergency.'),
          findsOneWidget);
    });
  });
}
