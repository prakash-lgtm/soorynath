import React, { useEffect, useState } from 'react';
import {
  Building2,
  Plus,
  Edit3,
  Power,
  KeyRound,
  RefreshCw,
  X,
  Users,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { DepartmentService } from '../../services/departmentService';
import { OperatorService } from '../../services/operatorService';
import { useEmergencies } from '../../context/EmergencyContext';
import { getOperatorEffectiveAvailability } from '../../utils/dispatchAvailability';
import { GlassCard } from '../../components/common/GlassCard';
import { generateSecureTemporaryPassword } from '../../utils/operatorUtils';
import type { Department, UserProfile } from '../../types';

export const ManageDepartmentsPage: React.FC = () => {
  const { emergencies } = useEmergencies();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [operators, setOperators] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Create Department Modal
  const [showCreate, setShowCreate] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit Department Modal
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Provision Department Login Modal
  const [loginDept, setLoginDept] = useState<Department | null>(null);
  const [loginName, setLoginName] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [depts, ops] = await Promise.all([
        DepartmentService.getDepartments(),
        OperatorService.getOperators(),
      ]);
      setDepartments(depts);
      setOperators(ops);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load departments');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await DepartmentService.createDepartment({ code, name, description });
      setSuccess(`Department "${name}" created.`);
      setShowCreate(false);
      setCode('');
      setName('');
      setDescription('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create department');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDept) return;
    setSaving(true);
    setError(null);
    try {
      await DepartmentService.updateDepartment(editingDept.id, {
        name: editName,
        description: editDesc,
      });
      setSuccess(`Department "${editName}" updated.`);
      setEditingDept(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update department');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (dept: Department) => {
    setError(null);
    try {
      await DepartmentService.setDepartmentStatus(dept.id, !dept.is_active);
      setSuccess(`Department "${dept.department_name}" ${dept.is_active ? 'deactivated' : 'activated'}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  const openProvisionLogin = (dept: Department) => {
    setLoginDept(dept);
    setLoginName(`${dept.department_name} Department Head`);
    setLoginEmail(`${dept.department_code.toLowerCase()}@sorynth.org`);
    setLoginPassword(generateSecureTemporaryPassword(14));
  };

  const handleProvisionLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginDept) return;
    setSaving(true);
    setError(null);
    try {
      const res = await DepartmentService.provisionDepartmentLogin({
        department_id: loginDept.id,
        full_name: loginName.trim(),
        email: loginEmail.trim(),
        initial_password: loginPassword,
      });
      if (!res.success) {
        throw new Error(res.error || 'Failed to provision department login.');
      }
      setSuccess(`Department login provisioned for ${loginDept.department_name} (${loginEmail}).`);
      setLoginDept(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to provision login');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Department Management
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Create, activate/deactivate departments, provision department logins, and monitor operator availability
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#102438] border border-black/[0.06] dark:border-cyan-400/15 text-xs font-semibold text-slate-700 dark:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_6px_16px_-4px_rgba(255,85,0,0.5)]"
          >
            <Plus className="w-4 h-4" />
            <span>New Department</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-[16px] bg-ios-red/15 border border-ios-red/30 text-xs text-ios-red font-medium">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3.5 rounded-[16px] bg-ios-green/15 border border-ios-green/30 text-xs text-ios-green font-medium">
          {success}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {departments.map((dept) => {
          const deptOps = operators.filter(
            (o) => o.department_id === dept.id && o.system_role === 'RESCUE_OPERATOR'
          );
          const availableCount = deptOps.filter(
            (o) => getOperatorEffectiveAvailability(o, emergencies).status === 'AVAILABLE'
          ).length;
          const onMissionCount = deptOps.filter(
            (o) => getOperatorEffectiveAvailability(o, emergencies).status === 'ON_MISSION'
          ).length;
          const onLeaveCount = deptOps.filter((o) => o.availability_status === 'ON_LEAVE').length;
          const deptLogins = operators.filter(
            (o) => o.department_id === dept.id && o.system_role === 'DEPARTMENT'
          );

          return (
            <GlassCard
              key={dept.id}
              title={dept.department_name}
              subtitle={`Code: ${dept.department_code}`}
              badge={
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    dept.is_active
                      ? 'bg-ios-green/15 text-ios-green border-ios-green/30'
                      : 'bg-ios-red/15 text-ios-red border-ios-red/30'
                  }`}
                >
                  {dept.is_active ? 'Active' : 'Inactive'}
                </span>
              }
            >
              <div className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-300 min-h-[32px]">
                  {dept.description || 'Emergency response department unit.'}
                </p>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-[#0b132b]/70 border border-black/[0.05] dark:border-cyan-400/10">
                    <Users className="w-3.5 h-3.5 text-cyan-500 mx-auto mb-1" />
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {deptOps.length}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">Operators</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-[#0b132b]/70 border border-black/[0.05] dark:border-cyan-400/10">
                    <CheckCircle2 className="w-3.5 h-3.5 text-ios-green mx-auto mb-1" />
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {availableCount}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      {onMissionCount > 0 ? `Avail (${onMissionCount} busy)` : 'Available'}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-[#0b132b]/70 border border-black/[0.05] dark:border-cyan-400/10">
                    <Clock className="w-3.5 h-3.5 text-amber-400 mx-auto mb-1" />
                    <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {onLeaveCount}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">On Leave</p>
                  </div>
                </div>

                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Department Logins:{' '}
                  <span className="font-semibold text-slate-800 dark:text-white">
                    {deptLogins.length > 0
                      ? deptLogins.map((l) => l.email).join(', ')
                      : 'Not provisioned yet'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDept(dept);
                      setEditName(dept.department_name);
                      setEditDesc(dept.description || '');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-[11px] font-semibold text-slate-700 dark:text-white hover:bg-slate-200 dark:hover:bg-white/[0.12]"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openProvisionLogin(dept)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30 text-[11px] font-semibold"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Create Login</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(dept)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border ml-auto ${
                      dept.is_active
                        ? 'bg-ios-red/10 text-ios-red border-ios-red/25'
                        : 'bg-ios-green/10 text-ios-green border-ios-green/25'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    <span>{dept.is_active ? 'Deactivate' : 'Activate'}</span>
                  </button>
                </div>
              </div>
            </GlassCard>
          );
        })}
      </div>

      {/* Create Department Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Create Department</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Code</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="e.g. HEALTH, FIRE, COASTAL"
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Health"
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Department operational scope..."
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
              >
                {saving ? 'Creating...' : 'Create Department'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Edit Department Modal */}
      {editingDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Department ({editingDept.department_code})
              </h3>
              <button type="button" onClick={() => setEditingDept(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleEdit} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Name</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Provision Department Login Modal */}
      {loginDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Provision {loginDept.department_name} Login
              </h3>
              <button type="button" onClick={() => setLoginDept(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleProvisionLogin} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Account Name</label>
                <input
                  required
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Department Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Temporary Password</label>
                <input
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
              >
                {saving ? 'Provisioning...' : 'Create Department Login'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
