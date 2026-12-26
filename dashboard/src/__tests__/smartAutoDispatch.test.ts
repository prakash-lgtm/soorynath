import { describe, it, expect } from 'vitest';
import dispatchSql from '../sql/03_smart_auto_dispatch_setup.sql?raw';
import emergencyServiceSource from '../services/emergencyService.ts?raw';
import drawerSource from '../components/emergencies/EmergencyDetailDrawer.tsx?raw';
import layoutSource from '../components/layout/DashboardLayout.tsx?raw';
import { getOperatorEffectiveAvailability } from '../utils/dispatchAvailability';
import type { Emergency, UserProfile } from '../types';

describe('SORYNTH — Smart Auto-Dispatch, Heartbeat & Auto-Reassignment', () => {
  it('preserves existing emergencies.assigned_operator_id and assigned_team_id while adding assignment history', () => {
    expect(dispatchSql).toContain('CREATE TABLE IF NOT EXISTS public.emergency_assignment_history');
    expect(dispatchSql).toContain("'AUTO_ASSIGNED'");
    expect(dispatchSql).toContain("'REJECTED'");
    expect(dispatchSql).toContain("'TIMED_OUT'");
    expect(dispatchSql).toContain("'OFFLINE_REASSIGNED'");
    expect(dispatchSql).toContain("'LEAVE_REASSIGNED'");
    expect(dispatchSql).toContain("'MANUAL_OVERRIDE'");
    expect(dispatchSql).toContain("'NO_OPERATOR_AVAILABLE'");
  });

  it('enforces online heartbeat (90s), AVAILABLE status, department match, and single active capacity', () => {
    expect(dispatchSql).toContain('CREATE OR REPLACE FUNCTION public.operator_heartbeat');
    expect(dispatchSql).toContain("interval '90 seconds'");
    expect(dispatchSql).toContain("upper(COALESCE(op.availability_status, '')) = 'AVAILABLE'");
    expect(dispatchSql).toContain('max_concurrent_emergencies integer NOT NULL DEFAULT 1');
    expect(dispatchSql).toContain('public.haversine_km');
  });

  it('supports automatic reassignment on leave, reject, timeout, and offline heartbeat', () => {
    expect(dispatchSql).toContain('CREATE OR REPLACE FUNCTION public.operator_reject_sos');
    expect(dispatchSql).toContain('CREATE OR REPLACE FUNCTION public.trg_reassign_on_operator_unavailable_fn');
    expect(dispatchSql).toContain('CREATE OR REPLACE FUNCTION public.process_emergency_dispatch_timeouts');
    expect(dispatchSql).toContain("'sorynth_dispatch_timeout_sweep'");
    expect(dispatchSql).toContain('REVOKE ALL ON FUNCTION public.trg_auto_route_new_sos() FROM PUBLIC, anon, authenticated');
    expect(dispatchSql).toContain('REVOKE ALL ON FUNCTION public.trg_record_initial_sos_dispatch_fn() FROM PUBLIC, anon, authenticated');
    expect(dispatchSql).toContain('REVOKE ALL ON FUNCTION public.trg_reassign_on_operator_unavailable_fn() FROM PUBLIC, anon, authenticated');
    expect(dispatchSql).toContain('NEW.max_concurrent_emergencies IS DISTINCT FROM OLD.max_concurrent_emergencies');
  });

  it('wires manual department operator override, reject, heartbeat, and urgent unassigned alert in dashboard', () => {
    expect(emergencyServiceSource).toContain("supabase.rpc('operator_heartbeat'");
    expect(emergencyServiceSource).toContain("supabase.rpc('department_assign_operator'");
    expect(emergencyServiceSource).toContain("supabase.rpc('operator_reject_sos'");
    expect(drawerSource).toContain('Assign / Override Department Operator:');
    expect(drawerSource).toContain('Decline / Re-Route SOS to Next Operator');
    expect(layoutSource).toContain('EmergencyService.sendHeartbeat()');
    expect(layoutSource).toContain('NO_ELIGIBLE_OPERATOR');
  });

  it('marks an assigned operator as ON_MISSION in Admin/Department views until resolved', () => {
    const op = {
      id: 'op-1',
      email: 'op1@sorynth.org',
      full_name: 'Coastal Op 1',
      rescue_role: 'DISPATCHER',
      jurisdiction_zone: 'Coastal',
      status: 'ACTIVE',
      is_active: true,
      availability_status: 'AVAILABLE',
      created_at: '2026-01-01T00:00:00Z',
    } as UserProfile;

    const activeEmergency = {
      id: 'em-1',
      emergency_code: 'SOR999001',
      is_guest: true,
      emergency_type: 'FIRE',
      latitude: 12.9,
      longitude: 74.8,
      communication_method: 'INTERNET',
      status: 'IN_ACTION',
      hop_count: 0,
      assigned_operator_id: 'op-1',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    } as Emergency;

    expect(getOperatorEffectiveAvailability(op, [activeEmergency]).status).toBe('ON_MISSION');
    expect(
      getOperatorEffectiveAvailability(op, [{ ...activeEmergency, status: 'RESOLVED' }]).status
    ).toBe('AVAILABLE');
    expect(
      getOperatorEffectiveAvailability({ ...op, availability_status: 'ON_LEAVE' }, [activeEmergency])
        .status
    ).toBe('ON_LEAVE');
  });
});
