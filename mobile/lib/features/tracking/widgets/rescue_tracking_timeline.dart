import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/constants/app_colors.dart';
import '../../../core/constants/app_constants.dart';
import '../../../data/models/emergency_model.dart';

enum TimelineStepState {
  completed,
  current,
  upcoming,
  cancelled,
}

class RescueTimelineStep {
  final String title;
  final String description;
  final TimelineStepState state;
  final DateTime? timestamp;

  const RescueTimelineStep({
    required this.title,
    required this.description,
    required this.state,
    this.timestamp,
  });
}

/// Builds the real-data step list for [RescueTrackingTimeline].
///
/// Only includes `Rescue Team Assigned` when `emergency.assignedTeam` contains
/// non-empty assignment data, and never fabricates `Team Arrived` or ETAs.
List<RescueTimelineStep> buildRescueTimelineSteps(EmergencyModel emergency) {
  final status = emergency.status;
  final assignedTeam = emergency.assignedTeam?.trim();
  final assignedOperator = emergency.assignedOperatorName?.trim();
  final assignedLabel = (assignedTeam != null && assignedTeam.isNotEmpty)
      ? assignedTeam
      : (assignedOperator != null && assignedOperator.isNotEmpty
          ? assignedOperator
          : null);
  final hasAssignedTeam = assignedLabel != null;
  final assignedDept = emergency.assignedDepartment?.trim();
  final deptSuffix = (assignedDept != null && assignedDept.isNotEmpty)
      ? ' ($assignedDept)'
      : '';

  final isDeliveredOrBeyond = status == EmergencyStatus.uploadedToServer ||
      status == EmergencyStatus.rescueTeamAcknowledged ||
      status == EmergencyStatus.inAction ||
      status == EmergencyStatus.resolved;

  final isAcknowledgedOrBeyond =
      status == EmergencyStatus.rescueTeamAcknowledged ||
          status == EmergencyStatus.inAction ||
          status == EmergencyStatus.resolved;

  final isDispatchedOrBeyond = status == EmergencyStatus.inAction ||
      status == EmergencyStatus.resolved;

  if (status == EmergencyStatus.cancelled) {
    final steps = <RescueTimelineStep>[
      RescueTimelineStep(
        title: 'SOS Request Sent',
        description:
            'Alert logged via ${emergency.communicationMethod.displayName}.',
        state: TimelineStepState.completed,
        timestamp: emergency.timestamp,
      ),
    ];

    if (emergency.acknowledgedAt != null) {
      steps.add(
        RescueTimelineStep(
          title: 'Department Accepted',
          description: 'Emergency was acknowledged by the response department.',
          state: TimelineStepState.completed,
          timestamp: emergency.acknowledgedAt,
        ),
      );
    }

    if (hasAssignedTeam) {
      steps.add(
        RescueTimelineStep(
          title: 'Rescue Team Assigned',
          description: 'Assigned to $assignedLabel$deptSuffix.',
          state: TimelineStepState.completed,
          timestamp: emergency.assignedAt,
        ),
      );
    }

    steps.add(
      RescueTimelineStep(
        title: 'Emergency Cancelled',
        description: 'This SOS alert was stood down and closed.',
        state: TimelineStepState.cancelled,
        timestamp: emergency.resolvedAt,
      ),
    );
    return steps;
  }

  final steps = <RescueTimelineStep>[
    RescueTimelineStep(
      title: 'SOS Request Sent',
      description: isDeliveredOrBeyond
          ? 'Your SOS signal was received by the SORYNTH network.'
          : 'Transmitting SOS alert via ${emergency.communicationMethod.displayName}.',
      state: isDeliveredOrBeyond
          ? TimelineStepState.completed
          : TimelineStepState.current,
      timestamp: emergency.timestamp,
    ),
    RescueTimelineStep(
      title: 'Department Accepted',
      description: isAcknowledgedOrBeyond || hasAssignedTeam
          ? 'The response department has accepted your emergency.'
          : isDeliveredOrBeyond
              ? 'Waiting for the response department to accept your SOS.'
              : 'Pending delivery to the response department.',
      state: isAcknowledgedOrBeyond || hasAssignedTeam
          ? TimelineStepState.completed
          : (status == EmergencyStatus.uploadedToServer
              ? TimelineStepState.current
              : TimelineStepState.upcoming),
      timestamp: emergency.acknowledgedAt,
    ),
  ];

  if (hasAssignedTeam) {
    steps.add(
      RescueTimelineStep(
        title: 'Rescue Team Assigned',
        description: 'Assigned to $assignedLabel$deptSuffix.',
        state: isDispatchedOrBeyond
            ? TimelineStepState.completed
            : TimelineStepState.current,
        timestamp: emergency.assignedAt,
      ),
    );
  }

  steps.addAll([
    RescueTimelineStep(
      title: 'Rescue Team Dispatched',
      description: status == EmergencyStatus.resolved
          ? 'Rescue team was dispatched to your location.'
          : status == EmergencyStatus.inAction
              ? 'Rescue team is actively dispatched and responding.'
              : (!hasAssignedTeam &&
                      status == EmergencyStatus.rescueTeamAcknowledged)
                  ? 'Department is coordinating rescue team dispatch.'
                  : 'Rescue dispatch will begin once a team is deployed.',
      state: status == EmergencyStatus.resolved
          ? TimelineStepState.completed
          : (status == EmergencyStatus.inAction ||
                  (!hasAssignedTeam &&
                      status == EmergencyStatus.rescueTeamAcknowledged)
              ? TimelineStepState.current
              : TimelineStepState.upcoming),
    ),
    RescueTimelineStep(
      title: 'Emergency Resolved',
      description: status == EmergencyStatus.resolved
          ? 'Emergency response is complete and this alert is closed.'
          : 'Final confirmation once rescue operations are complete.',
      state: status == EmergencyStatus.resolved
          ? TimelineStepState.completed
          : TimelineStepState.upcoming,
      timestamp: emergency.resolvedAt,
    ),
  ]);

  return steps;
}

/// Amazon-style vertical step-by-step live rescue tracking timeline.
class RescueTrackingTimeline extends StatefulWidget {
  final EmergencyModel emergency;

  const RescueTrackingTimeline({
    super.key,
    required this.emergency,
  });

  @override
  State<RescueTrackingTimeline> createState() => _RescueTrackingTimelineState();
}

class _RescueTrackingTimelineState extends State<RescueTrackingTimeline>
    with SingleTickerProviderStateMixin {
  static const Color _activeOrange = Color(0xFFFF5500);
  late final AnimationController _pulseController;

  @override
  void initState() {
    super.initState();
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _pulseController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final cardBg = isDark ? AppColors.darkCardSurface : AppColors.cardSurface;
    final cardBorder = isDark ? AppColors.darkBorder : AppColors.borderLight;
    final primaryText =
        isDark ? AppColors.darkPrimaryText : AppColors.textDark;
    final secondaryText =
        isDark ? AppColors.darkSecondaryText : AppColors.secondaryText;

    final steps = buildRescueTimelineSteps(widget.emergency);
    final completedCount = steps
        .where((s) => s.state == TimelineStepState.completed)
        .length;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: cardBorder),
        boxShadow: [
          BoxShadow(
            color: isDark
                ? Colors.black.withValues(alpha: 0.25)
                : AppColors.cardShadow,
            blurRadius: 10,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(
                Icons.local_shipping_outlined,
                size: 18,
                color: _activeOrange,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Live Rescue Tracking',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: primaryText,
                  ),
                ),
              ),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: (widget.emergency.status == EmergencyStatus.resolved
                          ? AppColors.successGreen
                          : widget.emergency.status == EmergencyStatus.cancelled
                              ? AppColors.emergencyRed
                              : _activeOrange)
                      .withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$completedCount/${steps.length}',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: widget.emergency.status == EmergencyStatus.resolved
                        ? AppColors.successGreen
                        : widget.emergency.status == EmergencyStatus.cancelled
                            ? AppColors.emergencyRed
                            : _activeOrange,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          for (var i = 0; i < steps.length; i++)
            _TimelineRow(
              step: steps[i],
              isLast: i == steps.length - 1,
              nextState: i < steps.length - 1 ? steps[i + 1].state : null,
              pulseAnimation: _pulseController,
              primaryText: primaryText,
              secondaryText: secondaryText,
              upcomingColor: isDark ? AppColors.darkDisabled : AppColors.textMuted,
              activeOrange: _activeOrange,
            ),
        ],
      ),
    );
  }
}

class _TimelineRow extends StatelessWidget {
  final RescueTimelineStep step;
  final bool isLast;
  final TimelineStepState? nextState;
  final Animation<double> pulseAnimation;
  final Color primaryText;
  final Color secondaryText;
  final Color upcomingColor;
  final Color activeOrange;

  const _TimelineRow({
    required this.step,
    required this.isLast,
    required this.nextState,
    required this.pulseAnimation,
    required this.primaryText,
    required this.secondaryText,
    required this.upcomingColor,
    required this.activeOrange,
  });

  @override
  Widget build(BuildContext context) {
    final isCompleted = step.state == TimelineStepState.completed;
    final isCurrent = step.state == TimelineStepState.current;
    final isCancelled = step.state == TimelineStepState.cancelled;

    final Color nodeColor;
    if (isCompleted) {
      nodeColor = AppColors.successGreen;
    } else if (isCurrent) {
      nodeColor = activeOrange;
    } else if (isCancelled) {
      nodeColor = AppColors.emergencyRed;
    } else {
      nodeColor = upcomingColor;
    }

    final lineColor = isCompleted &&
            (nextState == TimelineStepState.completed ||
                nextState == TimelineStepState.current)
        ? AppColors.successGreen
        : upcomingColor.withValues(alpha: 0.35);

    final formattedTime = step.timestamp != null
        ? DateFormat('MMM dd, hh:mm a').format(step.timestamp!.toLocal())
        : null;

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 28,
            child: Column(
              children: [
                _buildNode(nodeColor, isCompleted, isCurrent, isCancelled),
                if (!isLast)
                  Expanded(
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 350),
                      width: 2.5,
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      decoration: BoxDecoration(
                        color: lineColor,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(bottom: isLast ? 0 : 18),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 300),
                padding: isCurrent
                    ? const EdgeInsets.symmetric(horizontal: 12, vertical: 10)
                    : const EdgeInsets.only(top: 2),
                decoration: isCurrent
                    ? BoxDecoration(
                        color: activeOrange.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                          color: activeOrange.withValues(alpha: 0.35),
                        ),
                      )
                    : null,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            step.title,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: isCurrent || isCompleted
                                  ? FontWeight.w800
                                  : FontWeight.w600,
                              color: step.state == TimelineStepState.upcoming
                                  ? secondaryText
                                  : (isCurrent ? activeOrange : primaryText),
                            ),
                          ),
                        ),
                        if (isCurrent)
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: activeOrange,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: const Text(
                              'IN PROGRESS',
                              style: TextStyle(
                                fontSize: 9,
                                fontWeight: FontWeight.w900,
                                color: AppColors.white,
                                letterSpacing: 0.4,
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(
                      step.description,
                      style: TextStyle(
                        fontSize: 12,
                        height: 1.35,
                        color: secondaryText,
                      ),
                    ),
                    if (formattedTime != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        formattedTime,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: isCompleted
                              ? AppColors.successGreen
                              : secondaryText,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildNode(
    Color color,
    bool isCompleted,
    bool isCurrent,
    bool isCancelled,
  ) {
    if (isCurrent) {
      return AnimatedBuilder(
        animation: pulseAnimation,
        builder: (context, child) {
          final glowAlpha = 0.18 + (pulseAnimation.value * 0.22);
          return Container(
            width: 24,
            height: 24,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: color.withValues(alpha: glowAlpha),
              border: Border.all(color: color, width: 2),
            ),
            child: Center(
              child: Container(
                width: 9,
                height: 9,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: color,
                ),
              ),
            ),
          );
        },
      );
    }

    return AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      width: 24,
      height: 24,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: isCompleted || isCancelled
            ? color
            : color.withValues(alpha: 0.15),
        border: Border.all(
          color: color,
          width: isCompleted || isCancelled ? 0 : 1.5,
        ),
      ),
      child: Icon(
        isCompleted
            ? Icons.check_rounded
            : isCancelled
                ? Icons.close_rounded
                : Icons.circle,
        size: isCompleted || isCancelled ? 14 : 6,
        color: isCompleted || isCancelled ? AppColors.white : color,
      ),
    );
  }
}
