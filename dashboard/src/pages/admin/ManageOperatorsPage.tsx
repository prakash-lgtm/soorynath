import React, { useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  Edit3,
  KeyRound,
  UserX,
  UserCheck,
  Trash2,
  X,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { OperatorService } from '../../services/operatorService';
import { DepartmentService } from '../../services/departmentService';
import { getOperatorEffectiveAvailability } from '../../utils/dispatchAvailability';
import {
  generateNextOperatorEmail,
  generateNextEmployeeId,
  generateSecureTemporaryPassword,
  validatePasswordStrength,
} from '../../utils/operatorUtils';
import { GlassCard } from '../../components/common/GlassCard';
import type { Department, RescueRole, UserProfile } from '../../types';

export const ManageOperatorsPage: React.FC = () => {
  const { user: currentAuthUser, isAdmin, isDepartment, departmentId } = useAuth();
  const { emergencies } = useEmergencies();

  const [operators, setOperators] = useState<UserProfile[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Create Operator State
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [newFullName, setNewFullName] = useState<string>('');
  const [newEmail, setNewEmail] = useState<string>('');
  const [newEmployeeId, setNewEmployeeId] = useState<string>('');
  const [newRole, setNewRole] = useState<RescueRole>('DISPATCHER');
  const [newZone, setNewZone] = useState<string>('Central Command');
  const [newPassword, setNewPassword] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);

  // Edit Operator Modal State
  const [editingOp, setEditingOp] = useState<UserProfile | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editPhone, setEditPhone] = useState<string>('');
  const [editRole, setEditRole] = useState<RescueRole>('DISPATCHER');
  const [editZone, setEditZone] = useState<string>('');
  const [editDepartmentId, setEditDepartmentId] = useState<string>('');

  // Delete Operator Modal State
  const [deletingOp, setDeletingOp] = useState<UserProfile | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const loadOperators = async () => {
    setLoading(true);
    try {
      const [list, depts] = await Promise.all([
        OperatorService.getOperators(),
        DepartmentService.getDepartments().catch(() => [] as Department[]),
      ]);
      const scopedList = isDepartment && departmentId
        ? list.filter((o) => o.department_id === departmentId && o.system_role === 'RESCUE_OPERATOR')
        : list;
      setOperators(scopedList);
      setDepartments(depts);
      if (isDepartment && departmentId) {
        setSelectedDepartmentId(departmentId);
      } else if (!selectedDepartmentId && depts.length > 0) {
        setSelectedDepartmentId(depts[0].id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load operators');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOperators();
  }, [isDepartment, departmentId]);

  const handleOpenCreateModal = () => {
    setActionError(null);
    setActionSuccess(null);
    const nextEmail = generateNextOperatorEmail(operators.map((o) => o.email));
    const nextEmpId = generateNextEmployeeId(operators.map((o) => o.employee_id));
    setNewEmail(nextEmail);
    setNewEmployeeId(nextEmpId);
    setNewPassword(generateSecureTemporaryPassword(16));
    setNewFullName('');
    setNewRole('DISPATCHER');
    setNewZone('Central Command');
    setShowCreateModal(true);
  };

  const handleCreateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const pwCheck = validatePasswordStrength(newPassword);
    if (!pwCheck.isValid) {
      setActionError(pwCheck.error || 'Weak password');
      return;
    }

    setCreating(true);
    try {
      const targetDeptId = isDepartment && departmentId ? departmentId : selectedDepartmentId || undefined;
      const res = await OperatorService.createOperator({
        full_name: newFullName.trim(),
        email: newEmail.trim(),
        employee_id: newEmployeeId.trim(),
        rescue_role: newRole,
        jurisdiction_zone: newZone.trim(),
        department_id: targetDeptId,
        system_role: 'RESCUE_OPERATOR',
        status: 'ACTIVE',
        initial_password: newPassword,
      });

      if (!res.success) {
        setActionError(res.error || 'Failed to provision operator');
      } else {
        setShowCreateModal(false);
        setActionSuccess(`Provisioned operator ${res.employee_id} (${newEmail})`);
        await loadOperators();
      }
    } finally {
      setCreating(false);
    }
  };

  const handleOpenEditModal = (op: UserProfile) => {
    setEditingOp(op);
    setEditName(op.full_name || '');
    setEditPhone(op.phone_number || '');
    setEditRole(op.rescue_role || 'DISPATCHER');
    setEditZone(op.jurisdiction_zone || 'Central Command');
    setEditDepartmentId(op.department_id || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOp) return;
    setActionError(null);
    try {
      await OperatorService.updateOperator(editingOp.id, {
        full_name: editName.trim(),
        phone_number: editPhone.trim() || undefined,
        rescue_role: editRole,
        jurisdiction_zone: editZone.trim(),
      });
      if (isAdmin && editDepartmentId && editDepartmentId !== (editingOp.department_id || '')) {
        await OperatorService.assignOperatorDepartment(editingOp.id, editDepartmentId);
      }
      setEditingOp(null);
      setActionSuccess('Updated operator profile.');
      await loadOperators();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update operator');
    }
  };

  const handleResetPassword = async (op: UserProfile) => {
    setActionError(null);
    setActionSuccess(null);
    if (!op.email) {
      setActionError('Operator account has no email configured.');
      return;
    }
    const tempPw = generateSecureTemporaryPassword(16);
    const res = await OperatorService.resetOperatorPassword(op.id, op.email, tempPw);
    if (!res.success) {
      setActionError(res.error || 'Failed to reset password');
    } else {
      setActionSuccess(`Password reset initiated for ${op.email}. Temporary password: ${tempPw}`);
    }
  };

  const handleToggleStatus = async (op: UserProfile) => {
    setActionError(null);
    setActionSuccess(null);
    const nextStatus = op.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await OperatorService.setOperatorStatus(op.id, nextStatus);
      setActionSuccess(`Operator ${op.full_name} set to ${nextStatus}.`);
      await loadOperators();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const handleOpenDeleteModal = (op: UserProfile) => {
    setActionError(null);
    if (!isAdmin) {
      setActionError('Only Super Administrators can permanently delete operator accounts.');
      return;
    }
    if (currentAuthUser && op.id === currentAuthUser.id) {
      setActionError('You cannot delete your own active administrator account.');
      return;
    }
    setDeletingOp(op);
  };

  const handleCloseDeleteModal = () => {
    setDeletingOp(null);
  };

  const handleConfirmDelete = async () => {
    if (!deletingOp) return;
    setIsDeleting(true);
    setActionError(null);
    try {
      const res = await OperatorService.deleteOperator(deletingOp.id, currentAuthUser?.id);
      if (!res.success) {
        setActionError(res.error || 'Delete operator failed.');
      } else {
        setActionSuccess(`Operator ${deletingOp.full_name} permanently deleted.`);
        setDeletingOp(null);
        await loadOperators();
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-black/[0.06] dark:border-white/[0.08] pb-5">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-lg bg-ios-blue/15 border border-ios-blue/30 flex items-center justify-center text-ios-blue">
              <Users className="w-4 h-4" />
            </div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Operator Account Registry
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-ios-secondary">
            Provision, suspend, reset, or remove rescue station operator clearances
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-ios-blue text-white text-xs font-semibold hover:bg-ios-blue/90 shadow-ios-pill"
        >
          <UserPlus className="w-4 h-4" />
          <span>Provision Operator</span>
        </button>
      </div>

      {actionError && (
        <div className="p-3.5 rounded-[16px] bg-ios-red/15 border border-ios-red/35 text-xs text-ios-red font-medium">
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 rounded-[16px] bg-ios-green/15 border border-ios-green/35 text-xs text-ios-green font-medium">
          {actionSuccess}
        </div>
      )}

      <GlassCard title="Provisioned Personnel" subtitle={`${operators.length} registered accounts`}>
        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading personnel...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-[10px] font-bold uppercase text-slate-500 dark:text-ios-secondary">
                  <th className="py-3 pr-3">ID</th>
                  <th className="py-3 px-3">Operator</th>
                  <th className="py-3 px-3">Role / Zone</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.06]">
                {operators.map((op) => {
                  const isActive = op.status === 'ACTIVE';
                  const isSuperAdmin = op.system_role === 'SUPER_ADMIN';
                  const eff = getOperatorEffectiveAvailability(op, emergencies);

                  return (
                    <tr key={op.id}>
                      <td className="py-3 pr-3 font-mono font-bold text-slate-900 dark:text-white">
                        {op.employee_id || '—'}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {op.full_name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-ios-secondary">
                          {op.email}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold">
                          {isSuperAdmin ? 'SUPER_ADMIN' : op.rescue_role || 'DISPATCHER'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {op.jurisdiction_zone || 'Global'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              isActive
                                ? 'bg-ios-green/15 text-ios-green'
                                : 'bg-ios-red/15 text-ios-red'
                            }`}
                          >
                            {op.status}
                          </span>
                          {!isSuperAdmin && op.system_role !== 'DEPARTMENT' && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                eff.status === 'ON_MISSION'
                                  ? 'bg-[#FF5500]/15 text-[#FF5500] border-[#FF5500]/35'
                                  : eff.status === 'ON_LEAVE'
                                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                  : eff.status === 'AVAILABLE'
                                  ? 'bg-cyan-500/15 text-[#22D3EE] border-cyan-500/30'
                                  : 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                              }`}
                            >
                              {eff.status === 'ON_MISSION'
                                ? `ON_MISSION (${eff.activeMission?.emergency_code || 'SOS'})`
                                : eff.status}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            title="Edit Operator Profile"
                            onClick={() => handleOpenEditModal(op)}
                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.08] hover:bg-ios-blue/20 text-slate-700 dark:text-white"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Reset Operator Password"
                            onClick={() => handleResetPassword(op)}
                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.08] hover:bg-ios-orange/20 text-ios-orange"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title={isActive ? 'Deactivate Operator' : 'Reactivate Operator'}
                            onClick={() => handleToggleStatus(op)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.08] text-[10px] font-semibold"
                          >
                            {isActive ? (
                              <>
                                <UserX className="w-3.5 h-3.5 text-ios-orange" />
                                <span>Deactivate</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-ios-green" />
                                <span>Reactivate</span>
                              </>
                            )}
                          </button>

                          {op.id !== currentAuthUser?.id && !isSuperAdmin && (
                            <button
                              type="button"
                              title="Permanently Delete Operator"
                              data-testid={`delete-operator-btn-${op.employee_id || op.id}`}
                              onClick={() => handleOpenDeleteModal(op)}
                              className="p-1.5 rounded-lg bg-ios-red/15 hover:bg-ios-red/30 text-ios-red"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Create Operator Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-[22px] p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Provision Rescue Operator
              </h3>
              <button type="button" onClick={() => setShowCreateModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateOperator} className="space-y-3 text-xs">
              <input
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={newEmployeeId}
                  onChange={(e) => setNewEmployeeId(e.target.value)}
                  placeholder="RES-001"
                  className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40 font-mono"
                />
                <input
                  required
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="operator1@sorynth.org"
                  className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as RescueRole)}
                  className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
                >
                  <option value="DISPATCHER">DISPATCHER</option>
                  <option value="COMMANDER">COMMANDER</option>
                  <option value="PARAMEDIC">PARAMEDIC</option>
                  <option value="SEARCH_AND_RESCUE">SEARCH_AND_RESCUE</option>
                  <option value="VOLUNTEER">VOLUNTEER</option>
                </select>
                <input
                  required
                  value={newZone}
                  onChange={(e) => setNewZone(e.target.value)}
                  placeholder="Jurisdiction Zone"
                  className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
                />
              </div>
              {departments.length > 0 && (
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Department
                  </label>
                  <select
                    required
                    disabled={isDepartment}
                    value={isDepartment && departmentId ? departmentId : selectedDepartmentId}
                    onChange={(e) => setSelectedDepartmentId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40 disabled:opacity-60"
                  >
                    {departments
                      .filter((d) => d.is_active)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.department_name} ({d.department_code})
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <div className="flex gap-2">
                <input
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="High-entropy initial password"
                  className="flex-1 px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setNewPassword(generateSecureTemporaryPassword(16))}
                  className="px-3 rounded-[12px] bg-slate-200 dark:bg-white/10"
                  title="Regenerate Password"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="submit"
                disabled={creating}
                className="w-full py-2.5 rounded-[12px] bg-ios-blue text-white font-semibold"
              >
                {creating ? 'Provisioning...' : 'Create Operator Account'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingOp && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-[22px] p-6 max-w-md w-full space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit Operator ({editingOp.employee_id})</h3>
              <button type="button" onClick={() => setEditingOp(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <input
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
              <input
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="Phone Number"
                className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as RescueRole)}
                className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              >
                <option value="DISPATCHER">DISPATCHER</option>
                <option value="COMMANDER">COMMANDER</option>
                <option value="FIELD_LEAD">FIELD_LEAD</option>
                <option value="OBSERVER">OBSERVER</option>
              </select>
              <input
                required
                value={editZone}
                onChange={(e) => setEditZone(e.target.value)}
                placeholder="Jurisdiction Zone"
                className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
              {isAdmin && departments.length > 0 && (
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Department Assignment
                  </label>
                  <select
                    value={editDepartmentId}
                    onChange={(e) => setEditDepartmentId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
                  >
                    <option value="">Unassigned (Legacy)</option>
                    {departments
                      .filter((d) => d.is_active)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.department_name} ({d.department_code})
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <button
                type="submit"
                className="w-full py-2.5 rounded-[12px] bg-ios-blue text-white font-semibold"
              >
                Save Changes
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {deletingOp && (
        <div
          data-testid="delete-operator-modal"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="glass-panel rounded-[22px] p-6 max-w-md w-full space-y-4 text-xs">
            <h3 className="text-base font-bold text-ios-red">Confirm Permanent Deletion</h3>
            <div className="p-3.5 rounded-[14px] bg-slate-100 dark:bg-white/[0.04] space-y-1">
              <p className="font-bold text-slate-900 dark:text-white" data-testid="delete-modal-operator-name">
                {deletingOp.full_name}
              </p>
              <p className="font-mono text-ios-blue" data-testid="delete-modal-employee-id">
                {deletingOp.employee_id || '—'}
              </p>
              <p className="text-slate-500" data-testid="delete-modal-operator-email">
                {deletingOp.email}
              </p>
            </div>
            <p className="text-ios-red font-medium">
              Warning: This permanently deletes the account and cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleCloseDeleteModal}
                className="px-4 py-2 rounded-[12px] bg-slate-200 dark:bg-white/10 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-operator-btn"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-[12px] bg-ios-red text-white font-semibold disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
