import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:permission_handler/permission_handler.dart';

import '../../core/constants/app_colors.dart';
import '../../core/providers/app_providers.dart';
import '../../data/services/gps_service.dart';

/// Compact BLE Gateway relay banner + manual trigger shown on Home and Guest SOS
/// screens so any nearby SORYNTH phone with Internet automatically has Nearby
/// Devices permission and can pull & upload queued SOS packets from Node 2
/// (`SORYNTH-GW-NODE2`).
class GatewayRelayBar extends ConsumerStatefulWidget {
  const GatewayRelayBar({super.key});

  @override
  ConsumerState<GatewayRelayBar> createState() => _GatewayRelayBarState();
}

class _GatewayRelayBarState extends ConsumerState<GatewayRelayBar> {
  static bool _promptedBlePermissionThisSession = false;

  StreamSubscription<int>? _relaySub;
  bool _isScanning = false;
  bool _needsSettingsPermission = false;
  String? _statusMessage;

  bool get _isLiveDeviceRuntime =>
      !kIsWeb && !Platform.environment.containsKey('FLUTTER_TEST');

  @override
  void initState() {
    super.initState();
    final repo = ref.read(emergencyRepositoryProvider);
    _relaySub = repo.relayBridgeEventsStream.listen((count) {
      if (!mounted || count <= 0) return;
      final label = count == 1 ? '1 SOS alert' : '$count SOS alerts';
      setState(() {
        _statusMessage = 'Relayed $label to Rescue Dashboard';
      });
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        SnackBar(
          content: Text(
            'Relayed $label from nearby Node 2 Gateway to Rescue Dashboard!',
          ),
          backgroundColor: AppColors.successGreen,
          behavior: SnackBarBehavior.floating,
        ),
      );
    });

    if (_isLiveDeviceRuntime) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          unawaited(_ensureBlePermissions(requestIfDenied: true));
        }
      });
    }
  }

  @override
  void dispose() {
    _relaySub?.cancel();
    super.dispose();
  }

  Future<bool> _ensureBlePermissions({required bool requestIfDenied}) async {
    if (!_isLiveDeviceRuntime) return true;
    try {
      var scan = await Permission.bluetoothScan.status;
      var connect = await Permission.bluetoothConnect.status;
      var advertise = await Permission.bluetoothAdvertise.status;

      // Request BLE permissions alone first (single "Nearby devices" prompt on Android 12+)
      // via the shared permission queue so it never collides with Location dialogs.
      if ((!scan.isGranted || !connect.isGranted || !advertise.isGranted) &&
          requestIfDenied &&
          !scan.isPermanentlyDenied &&
          !connect.isPermanentlyDenied &&
          !_promptedBlePermissionThisSession) {
        _promptedBlePermissionThisSession = true;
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

      if (scan.isGranted && connect.isGranted) {
        unawaited(ref.read(emergencyRepositoryProvider).ensureBleMeshActive());
      }

      // After BLE permission settles, request Location sequentially if still missing
      // so fresh installs get GPS coordinates too without dropping BLE permissions.
      if (requestIfDenied && mounted) {
        final loc = await Permission.locationWhenInUse.status;
        if (loc.isGranted) {
          unawaited(
            ref.read(gpsNotifierProvider.notifier).refreshLocation(
                  promptPermission: false,
                ),
          );
        } else if (!loc.isPermanentlyDenied) {
          unawaited(
            ref.read(gpsNotifierProvider.notifier).refreshLocation(
                  promptPermission: true,
                ),
          );
        }
      }

      final blocked = scan.isPermanentlyDenied || connect.isPermanentlyDenied;
      if (mounted) {
        setState(() {
          _needsSettingsPermission = blocked;
        });
      }
      return scan.isGranted && connect.isGranted;
    } catch (_) {
      return false;
    }
  }

  Future<void> _onTapScanAndRelay() async {
    if (_isScanning) return;
    if (_needsSettingsPermission && _isLiveDeviceRuntime) {
      await openAppSettings();
      await _ensureBlePermissions(requestIfDenied: false);
      return;
    }

    if (_isLiveDeviceRuntime) {
      _promptedBlePermissionThisSession = false;
      final granted = await _ensureBlePermissions(requestIfDenied: true);
      if (!granted) {
        if (mounted) {
          setState(() {
            _statusMessage =
                'Grant Nearby Devices permission to scan Node 2 Gateway';
          });
        }
        return;
      }
    }

    setState(() {
      _isScanning = true;
      _statusMessage = 'Scanning nearby BLE for SORYNTH-GW-NODE2...';
    });

    try {
      final count = await ref
          .read(emergencyRepositoryProvider)
          .scanAndBridgeNearbyGatewayNow();

      if (!mounted) return;
      if (count <= 0) {
        setState(() {
          _statusMessage =
              'No queued SOS fetched (ensure Gateway in range & online)';
        });
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _statusMessage = 'Relay failed: $error';
      });
    } finally {
      if (mounted) {
        setState(() {
          _isScanning = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bgColor = isDark
        ? AppColors.primaryBlue.withValues(alpha: 0.14)
        : AppColors.primaryBlue.withValues(alpha: 0.06);
    final borderColor =
        AppColors.primaryBlue.withValues(alpha: isDark ? 0.35 : 0.22);
    final titleColor = isDark ? AppColors.white : AppColors.textDark;
    final subColor =
        isDark ? AppColors.darkSecondaryText : AppColors.secondaryText;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: borderColor),
      ),
      child: Row(
        children: [
          Icon(
            _isScanning ? Icons.bluetooth_searching_rounded : Icons.hub_rounded,
            size: 18,
            color: AppColors.primaryBlue,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'Nearby LoRa Gateway Relay',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: titleColor,
                  ),
                ),
                Text(
                  _statusMessage ??
                      'Auto-bridges queued Node 2 alerts when online',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w500,
                    color: subColor,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          TextButton(
            onPressed: _isScanning ? null : _onTapScanAndRelay,
            style: TextButton.styleFrom(
              foregroundColor: AppColors.white,
              backgroundColor: AppColors.primaryBlue,
              disabledBackgroundColor:
                  AppColors.primaryBlue.withValues(alpha: 0.5),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              minimumSize: const Size(0, 30),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
            ),
            child: _isScanning
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: AppColors.white,
                    ),
                  )
                : Text(
                    _needsSettingsPermission ? 'Enable BT' : 'Relay Now',
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
