import type { Emergency, UserProfile } from '../types';

export type EffectiveAvailability = 'AVAILABLE' | 'ON_MISSION' | 'ON_LEAVE' | 'UNAVAILABLE';

export function isEmergencyActiveForDispatch(em: Emergency): boolean {
  return !['RESOLVED', 'CANCELLED', 'FAILED'].includes(String(em.status || '').toUpperCase());
}

export function getOperatorActiveMission(
  operatorId: string,
  emergencies: Emergency[]
): Emergency | undefined {
  return emergencies.find(
    (em) => em.assigned_operator_id === operatorId && isEmergencyActiveForDispatch(em)
  );
}

export function getOperatorEffectiveAvailability(
  op: UserProfile,
  emergencies: Emergency[]
): { status: EffectiveAvailability; activeMission?: Emergency } {
  if (op.availability_status === 'ON_LEAVE') {
    return { status: 'ON_LEAVE' };
  }
  if (op.availability_status === 'UNAVAILABLE' || op.is_active === false || op.status === 'INACTIVE') {
    return { status: 'UNAVAILABLE' };
  }
  const activeMission = getOperatorActiveMission(op.id, emergencies);
  if (activeMission) {
    return { status: 'ON_MISSION', activeMission };
  }
  return { status: 'AVAILABLE' };
}
