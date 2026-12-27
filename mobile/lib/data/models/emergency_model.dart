import '../../core/constants/app_constants.dart';

class EmergencyModel {
  final String emergencyId; // e.g. SOR100001
  final String? backendId; // Optional database UUID (emergencies.id)
  final String personId;
  final String personName;
  final String? phone;
  final double latitude;
  final double longitude;
  final double? accuracy; // GPS accuracy in meters reported by Android
  final EmergencyType emergencyType;
  final String message;
  final CommunicationMethod communicationMethod;
  final EmergencyStatus status;
  final DateTime timestamp; // Original GPS fix timestamp
  final int hopCount;
  final List<String> relayPath;
  final bool isGuest;
  final int retryCount;
  final String? assignedTeam;
  final String? assignedOperatorName;
  final String? assignedDepartment;
  final String? assignmentState;
  final DateTime? assignedAt;
  final DateTime? acknowledgedAt;
  final DateTime? resolvedAt;
  final bool wasQueuedOffline;

  const EmergencyModel({
    required this.emergencyId,
    this.backendId,
    required this.personId,
    required this.personName,
    this.phone,
    required this.latitude,
    required this.longitude,
    this.accuracy,
    required this.emergencyType,
    this.message = 'SOS',
    required this.communicationMethod,
    required this.status,
    required this.timestamp,
    this.hopCount = 0,
    this.relayPath = const [],
    this.isGuest = false,
    this.retryCount = 0,
    this.assignedTeam,
    this.assignedOperatorName,
    this.assignedDepartment,
    this.assignmentState,
    this.assignedAt,
    this.acknowledgedAt,
    this.resolvedAt,
    this.wasQueuedOffline = false,
  });
  bool get hasValidCoordinates =>
      latitude >= -90.0 &&
      latitude <= 90.0 &&
      longitude >= -180.0 &&
      longitude <= 180.0 &&
      (latitude != 0.0 || longitude != 0.0);
  String get coordinatesFormatted => hasValidCoordinates
      ? '${latitude.toStringAsFixed(4)}, ${longitude.toStringAsFixed(4)}'
      : 'Location Unavailable';

  bool get isGpsAccurate =>
      hasValidCoordinates && accuracy != null && accuracy! <= 30.0;
  bool get isGpsApproximate =>
      !hasValidCoordinates || accuracy == null || accuracy! > 30.0;
  String get accuracyFormatted => (hasValidCoordinates && accuracy != null)
      ? '±${accuracy!.round()}m'
      : 'Location Unavailable';
  String get accuracyQualityLabel {
    if (!hasValidCoordinates) return 'Location Unavailable';
    if (accuracy == null) return 'Approximate Fix';
    if (isGpsAccurate) return 'Precise GPS Fix (±${accuracy!.round()}m)';
    return 'Approximate Fix (±${accuracy!.round()}m)';
  }

  /// Whether the alert has received verified confirmation from the SORYNTH server
  bool get isServerConfirmed =>
      status == EmergencyStatus.uploadedToServer ||
      status == EmergencyStatus.rescueTeamAcknowledged ||
      status == EmergencyStatus.inAction ||
      status == EmergencyStatus.resolved;

  /// Genuinely active SOS statuses on client device:
  /// Alert remains active from initial acquisition through delivery, acknowledgement,
  /// and rescue team action until it is resolved or cancelled.
  bool get isGenuinelyActive =>
      status != EmergencyStatus.resolved &&
      status != EmergencyStatus.cancelled;

  /// High-integrity status label: Only claims server delivery after server confirmation
  String get deliveryStatusLabel {
    if (isServerConfirmed) {
      return 'Server Delivery Confirmed';
    } else if (status == EmergencyStatus.gatewayReceived) {
      return 'LoRa Gateway Received (Server Uplink Pending)';
    } else if (status == EmergencyStatus.relayReceived) {
      return 'Relayed via LoRa Mesh (Server Uplink Pending)';
    } else if (status == EmergencyStatus.transmittingViaLora) {
      return 'Transmitting via LoRa Radio';
    } else if (status == EmergencyStatus.connectingToEsp32) {
      return 'Connecting to Hardware ESP32';
    } else if (status == EmergencyStatus.failed) {
      return 'Transmission Blocked';
    } else if (status == EmergencyStatus.cancelled) {
      return 'Cancelled by Sender';
    } else {
      return 'Queued Locally (Pending Server Delivery)';
    }
  }

  EmergencyModel copyWith({
    String? emergencyId,
    String? backendId,
    String? personId,
    String? personName,
    String? phone,
    double? latitude,
    double? longitude,
    double? accuracy,
    EmergencyType? emergencyType,
    String? message,
    CommunicationMethod? communicationMethod,
    EmergencyStatus? status,
    DateTime? timestamp,
    int? hopCount,
    List<String>? relayPath,
    bool? isGuest,
    int? retryCount,
    String? assignedTeam,
    String? assignedOperatorName,
    String? assignedDepartment,
    String? assignmentState,
    DateTime? assignedAt,
    DateTime? acknowledgedAt,
    DateTime? resolvedAt,
    bool? wasQueuedOffline,
  }) {
    return EmergencyModel(
      emergencyId: emergencyId ?? this.emergencyId,
      backendId: backendId ?? this.backendId,
      personId: personId ?? this.personId,
      personName: personName ?? this.personName,
      phone: phone ?? this.phone,
      latitude: latitude ?? this.latitude,
      longitude: longitude ?? this.longitude,
      accuracy: accuracy ?? this.accuracy,
      emergencyType: emergencyType ?? this.emergencyType,
      message: message ?? this.message,
      communicationMethod: communicationMethod ?? this.communicationMethod,
      status: status ?? this.status,
      timestamp: timestamp ?? this.timestamp,
      hopCount: hopCount ?? this.hopCount,
      relayPath: relayPath ?? this.relayPath,
      isGuest: isGuest ?? this.isGuest,
      retryCount: retryCount ?? this.retryCount,
      assignedTeam: assignedTeam ?? this.assignedTeam,
      assignedOperatorName: assignedOperatorName ?? this.assignedOperatorName,
      assignedDepartment: assignedDepartment ?? this.assignedDepartment,
      assignmentState: assignmentState ?? this.assignmentState,
      assignedAt: assignedAt ?? this.assignedAt,
      acknowledgedAt: acknowledgedAt ?? this.acknowledgedAt,
      resolvedAt: resolvedAt ?? this.resolvedAt,
      wasQueuedOffline: wasQueuedOffline ?? this.wasQueuedOffline,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'emergency_id': emergencyId,
      'emergency_code': emergencyId,
      if (backendId != null) 'backend_id': backendId,
      'person_id': personId,
      'person_name': personName,
      'sender_name': personName,
      'phone': phone,
      'sender_phone': phone,
      'latitude': latitude,
      'longitude': longitude,
      'accuracy': accuracy,
      'accuracy_meters': accuracy,
      'emergency_type': emergencyType.code,
      'message': message,
      'custom_message': message,
      'communication_method': communicationMethod.code,
      'status': status.code,
      'timestamp': timestamp.toIso8601String(),
      'created_at': timestamp.toIso8601String(),
      'hop_count': hopCount,
      'relay_path': relayPath,
      'is_guest': isGuest,
      'retry_count': retryCount,
      'assigned_team': assignedTeam,
      if (assignedOperatorName != null)
        'assigned_operator_name': assignedOperatorName,
      if (assignedDepartment != null)
        'assigned_department': assignedDepartment,
      if (assignmentState != null) 'assignment_state': assignmentState,
      if (assignedAt != null) 'assigned_at': assignedAt!.toIso8601String(),
      'acknowledged_at': acknowledgedAt?.toIso8601String(),
      'resolved_at': resolvedAt?.toIso8601String(),
      'was_queued_offline': wasQueuedOffline,
    };
  }

  /// Compact payload optimized for LoRa packets over BLE (< 255 bytes OTA)
  Map<String, dynamic> toLoRaPayload() {
    final trimmedName = personName.trim();
    final compactName = trimmedName.length > 16
        ? trimmedName.substring(0, 16)
        : trimmedName;
    final trimmedPhone = phone?.trim();
    final compactPhone = (trimmedPhone != null && trimmedPhone.isNotEmpty)
        ? (trimmedPhone.length > 15
            ? trimmedPhone.substring(0, 15)
            : trimmedPhone)
        : null;

    return {
      'id': emergencyId,
      't': emergencyType.code,
      'lat': double.parse(latitude.toStringAsFixed(6)),
      'lng': double.parse(longitude.toStringAsFixed(6)),
      'acc': accuracy?.round() ?? 0,
      'hops': hopCount,
      if (relayPath.isNotEmpty) 'path': relayPath,
      'ts': timestamp.millisecondsSinceEpoch ~/ 1000,
      'g': isGuest ? 1 : 0,
      if (compactName.isNotEmpty) 'n': compactName,
      if (compactPhone != null) 'p': compactPhone,
      'm': message.length > 40 ? message.substring(0, 40) : message,
    };
  }

  /// Parses compact LoRa/BLE `#SORYNTH#` or `#RELAY#` JSON payloads into [EmergencyModel].
  factory EmergencyModel.fromCompactMeshPayload(
    Map<String, dynamic> p, {
    String? fallbackId,
    int? hopCountOverride,
    List<String>? relayPathOverride,
    EmergencyStatus status = EmergencyStatus.relayReceived,
    CommunicationMethod? communicationMethodOverride,
  }) {
    final resolvedId =
        (p['id'] ?? p['emergency_id'] ?? p['emergency_code'] ?? fallbackId ?? '')
            .toString();
    final rawTs = (p['ts'] as num?)?.toInt();
    final parsedTimestamp = rawTs != null
        ? DateTime.fromMillisecondsSinceEpoch(rawTs * 1000, isUtc: true)
        : DateTime.now().toUtc();

    final rawPath = p['path'] ?? p['relay_path'];
    final List<String> parsedPath = relayPathOverride ??
        (rawPath is List
            ? rawPath.map((e) => e.toString()).where((e) => e.isNotEmpty).toList()
            : const []);
    final resolvedHops =
        hopCountOverride ?? (p['hops'] as num?)?.toInt() ?? parsedPath.length;

    return EmergencyModel(
      emergencyId: resolvedId,
      personId: (p['person_id'] ?? 'LORA_MESH').toString(),
      personName: (p['n'] ??
              p['victim_name'] ??
              p['sender_name'] ??
              p['person_name'] ??
              'LoRa Civilian')
          .toString(),
      phone: (p['p'] ?? p['phone'] ?? p['sender_phone'])?.toString(),
      latitude: (p['lat'] ?? p['latitude'] as num?)?.toDouble() ?? 0.0,
      longitude: (p['lng'] ?? p['longitude'] as num?)?.toDouble() ?? 0.0,
      accuracy:
          (p['acc'] ?? p['accuracy'] ?? p['accuracy_meters'] as num?)?.toDouble(),
      emergencyType: EmergencyType.fromCode(
          (p['t'] ?? p['emergency_type'] ?? 'OTHER').toString()),
      message: (p['m'] ??
              p['message'] ??
              p['custom_message'] ??
              'Emergency SOS via BLE/LoRa Mesh')
          .toString(),
      communicationMethod: communicationMethodOverride ??
          (resolvedHops > 1
              ? CommunicationMethod.loraRelay
              : CommunicationMethod.bluetoothLora),
      status: status,
      timestamp: parsedTimestamp,
      hopCount: resolvedHops,
      relayPath: parsedPath,
      isGuest: p['g'] == 1 || p['is_guest'] == true,
      wasQueuedOffline: true,
    );
  }

  static String? _nonEmptyString(dynamic value) {
    if (value == null) return null;
    final trimmed = value.toString().trim();
    if (trimmed.isEmpty || trimmed.toLowerCase() == 'null') return null;
    return trimmed;
  }

  factory EmergencyModel.fromJson(Map<String, dynamic> json) {
    final rawCode = json['emergency_code']?.toString().trim();
    final rawId = json['emergency_id']?.toString().trim();
    final rawBackendId = json['backend_id']?.toString().trim();
    final uuidRegex = RegExp(
      r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
    );

    String resolvedEmergencyId;
    String? resolvedBackendId =
        (rawBackendId != null && rawBackendId.isNotEmpty) ? rawBackendId : null;

    if (rawCode != null && rawCode.isNotEmpty && !uuidRegex.hasMatch(rawCode)) {
      resolvedEmergencyId = rawCode;
      if (resolvedBackendId == null &&
          rawId != null &&
          uuidRegex.hasMatch(rawId)) {
        resolvedBackendId = rawId;
      }
    } else if (rawId != null && rawId.isNotEmpty) {
      resolvedEmergencyId = rawId;
      if (resolvedBackendId == null && uuidRegex.hasMatch(rawId)) {
        resolvedBackendId = rawId;
      }
    } else {
      resolvedEmergencyId = '';
    }

    return EmergencyModel(
      emergencyId: resolvedEmergencyId,
      backendId: resolvedBackendId,
      personId:
          (json['person_id'] ?? json['user_id'] ?? 'ANONYMOUS').toString(),
      personName: (json['person_name'] ?? json['sender_name'] ?? 'Guest User')
          .toString(),
      phone: json['phone'] ?? json['sender_phone'],
      latitude: (json['latitude'] as num?)?.toDouble() ?? 0.0,
      longitude: (json['longitude'] as num?)?.toDouble() ?? 0.0,
      accuracy:
          (json['accuracy'] ?? json['accuracy_meters'] as num?)?.toDouble(),
      emergencyType:
          EmergencyType.fromCode(json['emergency_type']?.toString() ?? 'OTHER'),
      message: (json['message'] ?? json['custom_message'] ?? 'SOS').toString(),
      communicationMethod: CommunicationMethod.fromCode(
        json['communication_method']?.toString() ?? 'INTERNET',
      ),
      status: EmergencyStatus.fromCode(
          json['status']?.toString() ?? 'QUEUED_LOCALLY'),
      timestamp: json['timestamp'] != null
          ? DateTime.tryParse(json['timestamp'].toString()) ?? DateTime.now()
          : (json['created_at'] != null
              ? DateTime.tryParse(json['created_at'].toString()) ??
                  DateTime.now()
              : DateTime.now()),
      hopCount: (json['hop_count'] as num?)?.toInt() ?? 0,
      relayPath: (json['relay_path'] as List<dynamic>?)
              ?.map((e) => e.toString())
              .toList() ??
          const [],
      isGuest: json['is_guest'] as bool? ?? false,
      retryCount: (json['retry_count'] as num?)?.toInt() ?? 0,
      assignedTeam: _nonEmptyString(json['assigned_team']) ??
          _nonEmptyString(json['assigned_operator_name']),
      assignedOperatorName: _nonEmptyString(json['assigned_operator_name']),
      assignedDepartment: _nonEmptyString(json['assigned_department']),
      assignmentState: _nonEmptyString(json['assignment_state']),
      assignedAt: json['assigned_at'] != null
          ? DateTime.tryParse(json['assigned_at'].toString())
          : null,
      acknowledgedAt: json['acknowledged_at'] != null
          ? DateTime.tryParse(json['acknowledged_at'].toString())
          : null,
      resolvedAt: json['resolved_at'] != null
          ? DateTime.tryParse(json['resolved_at'].toString())
          : null,
      wasQueuedOffline: json['was_queued_offline'] as bool? ??
          (json['status'] == 'QUEUED_LOCALLY' ||
              json['status'] == 'PENDING' ||
              json['status'] == 'STORED'),
    );
  }
}
