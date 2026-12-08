import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum GpsQuality {
  unavailable,
  approximate, // Accuracy > 30 meters (e.g. cellular tower triangulation)
  accurate,    // Accuracy <= 30 meters (direct GNSS/GPS satellite fix)
}

class GpsResult {
  final bool isSuccess;
  final double latitude;
  final double longitude;
  final double accuracy; // Accuracy in meters reported by Android GPS HAL
  final double altitude;
  final DateTime timestamp; // Original GPS fix timestamp
  final bool isMocked;
  final String? errorMessage;
  final bool isPermissionDenied;
  final bool isServiceDisabled;

  const GpsResult({
    required this.isSuccess,
    this.latitude = 0.0,
    this.longitude = 0.0,
    this.accuracy = 0.0,
    this.altitude = 0.0,
    required this.timestamp,
    this.isMocked = false,
    this.errorMessage,
    this.isPermissionDenied = false,
    this.isServiceDisabled = false,
  });

  GpsQuality get quality {
    if (!isSuccess) return GpsQuality.unavailable;
    if (accuracy <= 30.0) return GpsQuality.accurate;
    return GpsQuality.approximate;
  }

  bool get isAccurate => quality == GpsQuality.accurate;
  bool get isApproximate => quality == GpsQuality.approximate;

  String get qualityBadgeLabel {
    switch (quality) {
      case GpsQuality.accurate:
        return 'Precise GPS Fix (±${accuracy.round()}m)';
      case GpsQuality.approximate:
        return 'Approximate Fix (±${accuracy.round()}m)';
      case GpsQuality.unavailable:
        return 'GPS Fix Unavailable';
    }
  }

  String? get warningMessage {
    if (quality == GpsQuality.approximate) {
      return 'GPS accuracy is ±${accuracy.round()}m. High-precision satellite lock pending; rescue perimeter will be expanded.';
    }
    return null;
  }

  factory GpsResult.success(Position pos) {
    return GpsResult(
      isSuccess: true,
      latitude: pos.latitude,
      longitude: pos.longitude,
      accuracy: pos.accuracy,
      altitude: pos.altitude,
      timestamp: pos.timestamp,
      isMocked: pos.isMocked,
    );
  }

  factory GpsResult.failure({
    required String message,
    bool isPermissionDenied = false,
    bool isServiceDisabled = false,
  }) {
    return GpsResult(
      isSuccess: false,
      timestamp: DateTime.now(),
      errorMessage: message,
      isPermissionDenied: isPermissionDenied,
      isServiceDisabled: isServiceDisabled,
    );
  }
}

class GpsService {
  static const String _prefLatKey = 'sorynth_last_gps_lat_v1';
  static const String _prefLngKey = 'sorynth_last_gps_lng_v1';
  static const String _prefAccKey = 'sorynth_last_gps_acc_v1';
  static Future<LocationPermission>? _inFlightPermRequest;
  static Future<void> _permQueueTail = Future<void>.value();

  GpsService();

  /// Serializes all Android runtime OS permission dialogs (Location and BLE) so
  /// concurrent requests on startup never collide and cancel each other.
  static Future<T> runSerializedPermission<T>(
    Future<T> Function() action,
  ) {
    final next = _permQueueTail.then((_) => action());
    _permQueueTail = next.then((_) {}, onError: (_) {});
    return next;
  }

  Future<LocationPermission> ensurePermission({bool prompt = true}) async {
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied && prompt) {
      if (_inFlightPermRequest != null) {
        return await _inFlightPermRequest!;
      }
      final completer = Completer<LocationPermission>();
      _inFlightPermRequest = completer.future;
      try {
        permission = await runSerializedPermission(
          () => Geolocator.requestPermission(),
        );
        completer.complete(permission);
      } catch (e) {
        permission = await Geolocator.checkPermission();
        completer.complete(permission);
      } finally {
        _inFlightPermRequest = null;
      }
    }
    return permission;
  }

  Future<void> persistGpsFix(double lat, double lng, double acc) async {
    if (lat == 0.0 && lng == 0.0) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setDouble(_prefLatKey, lat);
      await prefs.setDouble(_prefLngKey, lng);
      await prefs.setDouble(_prefAccKey, acc);
    } catch (_) {}
  }

  Future<GpsResult?> getCachedLastKnownGps() async {
    for (final forceMgr in [false, true]) {
      try {
        final last = await Geolocator.getLastKnownPosition(
          forceAndroidLocationManager: forceMgr,
        );
        if (last != null && (last.latitude != 0.0 || last.longitude != 0.0)) {
          await persistGpsFix(last.latitude, last.longitude, last.accuracy);
          return GpsResult.success(last);
        }
      } catch (_) {}
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      final lat = prefs.getDouble(_prefLatKey);
      final lng = prefs.getDouble(_prefLngKey);
      final acc = prefs.getDouble(_prefAccKey) ?? 120.0;
      if (lat != null && lng != null && (lat != 0.0 || lng != 0.0)) {
        return GpsResult(
          isSuccess: true,
          latitude: lat,
          longitude: lng,
          accuracy: acc < 50.0 ? 50.0 : acc,
          timestamp: DateTime.now(),
        );
      }
    } catch (_) {}
    return null;
  }

  /// Acquires location without popping an OS permission prompt (used on initial mount
  /// so startup Bluetooth permission dialogs do not collide).
  Future<GpsResult> getCurrentLocationWithoutPrompt({
    Duration timeout = const Duration(seconds: 8),
  }) =>
      _acquireLocation(timeout: timeout, promptPermission: false);

  /// Check GPS permissions and location services, then request accurate position
  /// with multi-tier fallback (High Fused -> Low Fused Indoor -> Raw LocationManager -> Cached).
  Future<GpsResult> getCurrentLocation({
    Duration timeout = const Duration(seconds: 8),
  }) =>
      _acquireLocation(timeout: timeout, promptPermission: true);

  Future<GpsResult> _acquireLocation({
    required Duration timeout,
    required bool promptPermission,
  }) async {
    try {
      // 1. Check if location services are enabled on the phone
      final bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        final cached = await getCachedLastKnownGps();
        if (cached != null) return cached;
        return GpsResult.failure(
          message: 'Location services (GPS) are turned off on your device.',
          isServiceDisabled: true,
        );
      }

      // 2. Check / request location permissions (serialized to avoid Android collision)
      final LocationPermission permission =
          await ensurePermission(prompt: promptPermission);
      if (permission == LocationPermission.denied) {
        return GpsResult.failure(
          message:
              'Location permission is required. Please allow Location access.',
          isPermissionDenied: true,
        );
      }

      if (permission == LocationPermission.deniedForever) {
        return GpsResult.failure(
          message:
              'Location permission is permanently denied. Please enable it in device settings.',
          isPermissionDenied: true,
        );
      }

      // 3. Acquire current location with high accuracy (Fused GNSS/Wi-Fi/Cell)
      final Position position = await Geolocator.getCurrentPosition(
        locationSettings: AndroidSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: timeout,
          forceLocationManager: false,
          intervalDuration: const Duration(seconds: 1),
        ),
      );

      await persistGpsFix(
        position.latitude,
        position.longitude,
        position.accuracy,
      );
      return GpsResult.success(position);
    } catch (e) {
      debugPrint(
          '[GpsService] High-accuracy GPS failed ($e). Trying fused low & raw fallbacks...');

      // 4a. Try Fused low-accuracy (resolves indoors in < 2s via cell/Wi-Fi cache)
      final fallbackLimit = timeout <= const Duration(seconds: 6)
          ? const Duration(seconds: 2)
          : const Duration(seconds: 3);
      try {
        final Position fusedCoarse = await Geolocator.getCurrentPosition(
          locationSettings: AndroidSettings(
            accuracy: LocationAccuracy.low,
            timeLimit: fallbackLimit,
            forceLocationManager: false,
          ),
        );
        if (fusedCoarse.latitude != 0.0 || fusedCoarse.longitude != 0.0) {
          await persistGpsFix(
            fusedCoarse.latitude,
            fusedCoarse.longitude,
            fusedCoarse.accuracy,
          );
          return GpsResult.success(fusedCoarse);
        }
      } catch (_) {}

      // 4b. Try raw Android LocationManager fallback (no Google Play Services dependency)
      try {
        final Position rawCoarse = await Geolocator.getCurrentPosition(
          locationSettings: AndroidSettings(
            accuracy: LocationAccuracy.low,
            timeLimit: fallbackLimit,
            forceLocationManager: true,
          ),
        );
        if (rawCoarse.latitude != 0.0 || rawCoarse.longitude != 0.0) {
          await persistGpsFix(
            rawCoarse.latitude,
            rawCoarse.longitude,
            rawCoarse.accuracy,
          );
          return GpsResult.success(rawCoarse);
        }
      } catch (_) {}

      // 5. Fallback to last known OS or persisted position if available
      final cached = await getCachedLastKnownGps();
      if (cached != null) {
        return cached;
      }

      return GpsResult.failure(
        message:
            'Could not obtain GPS fix. Please ensure Location is enabled.',
      );
    }
  }

  /// Listen to live location updates
  Stream<Position> getPositionStream() {
    return Geolocator.getPositionStream(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 5,
      ),
    );
  }

  /// Open device location settings
  Future<bool> openLocationSettings() => Geolocator.openLocationSettings();

  /// Open app permission settings
  Future<bool> openAppSettings() => Geolocator.openAppSettings();
}
