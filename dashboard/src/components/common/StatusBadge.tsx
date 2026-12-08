import React from 'react';
import type { EmergencyStatus, EmergencyType } from '../../types';

interface EmergencyStatusBadgeProps {
  status: EmergencyStatus;
  size?: 'sm' | 'md';
}

const STATUS_STYLES: Record<EmergencyStatus, { label: string; classes: string; dot: string }> = {
  PENDING: {
    label: 'Pending',
    classes: 'bg-ios-orange/15 text-ios-orange border-ios-orange/30',
    dot: 'bg-ios-orange',
  },
  STORED: {
    label: 'Stored (DTN)',
    classes: 'bg-ios-yellow/15 text-ios-yellow border-ios-yellow/30',
    dot: 'bg-ios-yellow',
  },
  TRANSMITTING: {
    label: 'Transmitting',
    classes: 'bg-ios-cyan/15 text-ios-cyan border-ios-cyan/30',
    dot: 'bg-ios-cyan animate-pulse',
  },
  RELAYED: {
    label: 'LoRa Relayed',
    classes: 'bg-ios-purple/15 text-ios-purple border-ios-purple/30',
    dot: 'bg-ios-purple',
  },
  DELIVERED: {
    label: 'Received SOS',
    classes: 'bg-ios-red/15 text-ios-red border-ios-red/30',
    dot: 'bg-ios-red animate-pulse',
  },
  ACKNOWLEDGED: {
    label: 'Acknowledged',
    classes: 'bg-ios-orange/15 text-ios-orange border-ios-orange/30',
    dot: 'bg-ios-orange',
  },
  IN_ACTION: {
    label: 'Dispatch Active',
    classes: 'bg-ios-blue/15 text-ios-blue border-ios-blue/30',
    dot: 'bg-ios-blue animate-pulse',
  },
  RESOLVED: {
    label: 'Resolved',
    classes: 'bg-ios-green/15 text-ios-green border-ios-green/30',
    dot: 'bg-ios-green',
  },
  CANCELLED: {
    label: 'Cancelled',
    classes: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
    dot: 'bg-slate-400',
  },
  FAILED: {
    label: 'Failed',
    classes: 'bg-ios-red/15 text-ios-red border-ios-red/30',
    dot: 'bg-ios-red',
  },
};

export const EmergencyStatusBadge: React.FC<EmergencyStatusBadgeProps> = ({ status, size = 'md' }) => {
  const cfg = STATUS_STYLES[status] || STATUS_STYLES.PENDING;
  const sizeClasses = size === 'sm' ? 'px-2.5 py-0.5 text-[10px]' : 'px-3 py-1 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold tracking-tight whitespace-nowrap ${cfg.classes} ${sizeClasses}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      <span>{cfg.label}</span>
    </span>
  );
};

interface EmergencyTypeBadgeProps {
  type: EmergencyType;
}

const TYPE_STYLES: Record<EmergencyType, { label: string; classes: string }> = {
  MEDICAL: {
    label: 'Medical',
    classes: 'bg-ios-red/10 text-ios-red border-ios-red/25',
  },
  ACCIDENT: {
    label: 'Accident',
    classes: 'bg-ios-orange/10 text-ios-orange border-ios-orange/25',
  },
  FIRE: {
    label: 'Fire Alert',
    classes: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25',
  },
  NATURAL_DISASTER: {
    label: 'Natural Disaster',
    classes: 'bg-ios-purple/10 text-ios-purple border-ios-purple/25',
  },
  LOST_STRANDED: {
    label: 'Lost / Stranded',
    classes: 'bg-ios-cyan/10 text-sky-600 dark:text-ios-cyan border-ios-cyan/25',
  },
  OTHER: {
    label: 'Other Urgent',
    classes: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25',
  },
};

export const EmergencyTypeBadge: React.FC<EmergencyTypeBadgeProps> = ({ type }) => {
  const cfg = TYPE_STYLES[type] || TYPE_STYLES.OTHER;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${cfg.classes}`}>
      {cfg.label}
    </span>
  );
};
