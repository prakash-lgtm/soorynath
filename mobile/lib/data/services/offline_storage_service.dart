import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/constants/app_constants.dart';
import '../models/emergency_model.dart';

class OfflineStorageService {
  final SharedPreferences _prefs;

  OfflineStorageService(this._prefs);

  static Future<OfflineStorageService> init() async {
    final prefs = await SharedPreferences.getInstance();
    return OfflineStorageService(prefs);
  }

  // ---------------------------------------------------------------------------
  // Onboarding & General App Settings
  // ---------------------------------------------------------------------------
  bool isOnboardingCompleted() {
    return _prefs.getBool(AppConstants.keyOnboardingComplete) ?? false;
  }

  Future<void> setOnboardingCompleted(bool completed) async {
    await _prefs.setBool(AppConstants.keyOnboardingComplete, completed);
  }

  // ---------------------------------------------------------------------------
  // Guest Emergency Identity
  // ---------------------------------------------------------------------------
  String getOrCreateGuestId() {
    final existing = _prefs.getString(AppConstants.keyGuestId);
    if (existing != null && existing.isNotEmpty) {
      return existing;
    }
    // Generate unpredictable cryptographically secure identifier
    final rand = Random.secure();
    final bytes = List<int>.generate(8, (_) => rand.nextInt(256));
    final hexString = bytes
        .map((b) => b.toRadixString(16).padLeft(2, '0'))
        .join()
        .toUpperCase();
    final newGuestId = 'GUEST-$hexString';
    _prefs.setString(AppConstants.keyGuestId, newGuestId);
    return newGuestId;
  }

  // ---------------------------------------------------------------------------
  // Active Emergency Session
  // ---------------------------------------------------------------------------
  String? getActiveEmergencyId() {
    return _prefs.getString(AppConstants.keyActiveEmergencyId);
  }

  Future<void> saveActiveEmergencyId(String emergencyId) async {
    await _prefs.setString(AppConstants.keyActiveEmergencyId, emergencyId);
  }

  Future<void> clearActiveEmergency() async {
    await _prefs.remove(AppConstants.keyActiveEmergencyId);
  }

  String getOrCreatePeerNodeId() {
    final guestId = getOrCreateGuestId();
    final suffix = guestId.length >= 4
        ? guestId.substring(guestId.length - 4)
        : guestId;
    return 'PH_$suffix';
  }

  // ---------------------------------------------------------------------------
  // Offline SOS Emergency Queue & History Persistence
  // ---------------------------------------------------------------------------

  List<EmergencyModel> _decodeEmergencyList(String key) {
    final rawList = _prefs.getStringList(key);
    if (rawList == null || rawList.isEmpty) return [];

    final parsed = <EmergencyModel>[];
    for (final itemStr in rawList) {
      try {
        final decoded = jsonDecode(itemStr);
        if (decoded is Map<String, dynamic>) {
          final em = EmergencyModel.fromJson(decoded);
          if (em.emergencyId.isNotEmpty) {
            parsed.add(em);
          }
        }
      } catch (e) {
        debugPrint('[OfflineStorage] Skipped corrupt record in $key: $e');
      }
    }
    parsed.sort((a, b) => b.timestamp.compareTo(a.timestamp));
    return parsed;
  }

  List<EmergencyModel> getAllEmergencies() {
    return _decodeEmergencyList(AppConstants.keyPendingEmergencies);
  }

  List<EmergencyModel> getPendingEmergencies() {
    return getAllEmergencies().where((e) {
      return e.status != EmergencyStatus.uploadedToServer &&
          e.status != EmergencyStatus.rescueTeamAcknowledged &&
          e.status != EmergencyStatus.inAction &&
          e.status != EmergencyStatus.resolved &&
          e.status != EmergencyStatus.cancelled;
    }).toList();
  }

  EmergencyModel? getEmergencyById(String emergencyId) {
    final list = getAllEmergencies();
    final index = list.indexWhere((e) => e.emergencyId == emergencyId);
    if (index != -1) return list[index];
    return null;
  }

  Future<void> saveEmergency(EmergencyModel emergency) async {
    final list = getAllEmergencies();
    final existingIndex =
        list.indexWhere((e) => e.emergencyId == emergency.emergencyId);

    if (existingIndex >= 0) {
      final existing = list[existingIndex];
      final existingIsTerminal = !existing.isGenuinelyActive;
      final incomingIsTerminal = !emergency.isGenuinelyActive;
      // Never allow stale polling or offline sync to reactivate a terminal SOS.
      if (existingIsTerminal && !incomingIsTerminal) {
        debugPrint(
          '[OfflineStorage] Ignored non-terminal update (${emergency.status.code}) for terminal emergency ${emergency.emergencyId}.',
        );
        return;
      }
      list[existingIndex] = emergency;
    } else {
      list.insert(0, emergency);
    }

    final rawList = list.map((e) => jsonEncode(e.toJson())).toList();
    await _prefs.setStringList(AppConstants.keyPendingEmergencies, rawList);
    if (!emergency.isGenuinelyActive &&
        getActiveEmergencyId() == emergency.emergencyId) {
      await clearActiveEmergency();
    }
    debugPrint('[OfflineStorage] Saved emergency: ${emergency.emergencyId} with status ${emergency.status.code}');
  }

  Future<void> updateEmergencyStatus(
    String emergencyId,
    EmergencyStatus newStatus, {
    int? hopCount,
    List<String>? relayPath,
    DateTime? acknowledgedAt,
    DateTime? resolvedAt,
  }) async {
    final existing = getEmergencyById(emergencyId);
    if (existing == null) return;
    final existingIsTerminal = !existing.isGenuinelyActive;
    final newIsTerminal = newStatus == EmergencyStatus.resolved ||
        newStatus == EmergencyStatus.cancelled;
    if (existingIsTerminal && !newIsTerminal) {
      return;
    }

    final updated = existing.copyWith(
      status: newStatus,
      hopCount: hopCount ?? existing.hopCount,
      relayPath: relayPath ?? existing.relayPath,
      acknowledgedAt: acknowledgedAt ?? existing.acknowledgedAt,
      resolvedAt: resolvedAt ?? existing.resolvedAt,
    );

    await saveEmergency(updated);
  }

  Future<void> removeEmergency(String emergencyId) async {
    final list = getAllEmergencies();
    list.removeWhere((e) => e.emergencyId == emergencyId);
    final rawList = list.map((e) => jsonEncode(e.toJson())).toList();
    await _prefs.setStringList(AppConstants.keyPendingEmergencies, rawList);
  }

  // ---------------------------------------------------------------------------
  // Multi-Hop Phone-to-Phone Relay Transit Queue & Delivered Deduplication
  // ---------------------------------------------------------------------------

  List<EmergencyModel> getRelayTransitQueue() {
    return _decodeEmergencyList(AppConstants.keyRelayTransitQueue);
  }

  Future<void> saveRelayTransitItem(EmergencyModel item) async {
    if (isEmergencyMarkedDelivered(item.emergencyId)) return;
    final list = getRelayTransitQueue();
    final idx = list.indexWhere((e) => e.emergencyId == item.emergencyId);
    if (idx >= 0) {
      // Keep higher hop/progress state when merging
      list[idx] = item;
    } else {
      list.insert(0, item);
      if (list.length > 32) {
        list.removeRange(32, list.length);
      }
    }
    final rawList = list.map((e) => jsonEncode(e.toJson())).toList();
    await _prefs.setStringList(AppConstants.keyRelayTransitQueue, rawList);
  }

  Future<void> removeRelayTransitItem(String emergencyId) async {
    final list = getRelayTransitQueue();
    list.removeWhere((e) => e.emergencyId == emergencyId);
    final rawList = list.map((e) => jsonEncode(e.toJson())).toList();
    await _prefs.setStringList(AppConstants.keyRelayTransitQueue, rawList);
  }

  bool isEmergencyMarkedDelivered(String emergencyId) {
    final delivered =
        _prefs.getStringList(AppConstants.keyDeliveredEmergencyIds) ??
            const [];
    return delivered.contains(emergencyId);
  }

  Future<void> markEmergencyIdDelivered(String emergencyId) async {
    if (emergencyId.isEmpty) return;
    final delivered = List<String>.from(
        _prefs.getStringList(AppConstants.keyDeliveredEmergencyIds) ??
            const []);
    delivered.remove(emergencyId);
    delivered.insert(0, emergencyId);
    if (delivered.length > 64) {
      delivered.removeRange(64, delivered.length);
    }
    await _prefs.setStringList(
        AppConstants.keyDeliveredEmergencyIds, delivered);
    await removeRelayTransitItem(emergencyId);
  }
}

