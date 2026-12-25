import React from 'react';
import { Search, RotateCcw } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import type { EmergencyFilterOptions } from '../../types';

export const EmergencyFilterBar: React.FC = () => {
  const { filters, setFilters } = useEmergencies();

  const updateFilter = <K extends keyof EmergencyFilterOptions>(
    key: K,
    value: EmergencyFilterOptions[K]
  ) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const resetFilters = () => {
    setFilters({
      searchQuery: '',
      status: 'ALL',
      emergencyType: 'ALL',
      communicationMethod: 'ALL',
      isGuest: 'ALL',
      sortBy: 'created_at_desc',
    });
  };

  return (
    <div className="glass-panel rounded-[20px] p-4 flex flex-wrap items-center gap-3">
      {/* Search box */}
      <div className="relative flex-1 min-w-[200px]">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={filters.searchQuery}
          onChange={(e) => updateFilter('searchQuery', e.target.value)}
          placeholder="Search SOS code, name, phone, message..."
          className="w-full pl-9 pr-3.5 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
        />
      </div>

      {/* Status filter */}
      <select
        value={filters.status}
        onChange={(e) => updateFilter('status', e.target.value as EmergencyFilterOptions['status'])}
        className="px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
      >
        <option value="ALL">All Statuses</option>
        <option value="RECEIVED">Incoming / Received</option>
        <option value="ACKNOWLEDGED">Acknowledged</option>
        <option value="RESPONDING">In Action / Dispatched</option>
        <option value="RESOLVED">Resolved</option>
        <option value="CANCELLED">Cancelled</option>
      </select>

      {/* Type filter */}
      <select
        value={filters.emergencyType}
        onChange={(e) =>
          updateFilter('emergencyType', e.target.value as EmergencyFilterOptions['emergencyType'])
        }
        className="px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
      >
        <option value="ALL">All Categories</option>
        <option value="MEDICAL">Medical</option>
        <option value="ACCIDENT">Accident</option>
        <option value="FIRE">Fire Alert</option>
        <option value="NATURAL_DISASTER">Natural Disaster</option>
        <option value="LOST_STRANDED">Lost / Stranded</option>
        <option value="OTHER">Other Urgent</option>
      </select>

      {/* Channel filter */}
      <select
        value={filters.communicationMethod}
        onChange={(e) =>
          updateFilter(
            'communicationMethod',
            e.target.value as EmergencyFilterOptions['communicationMethod']
          )
        }
        className="px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
      >
        <option value="ALL">All Channels</option>
        <option value="INTERNET">Internet</option>
        <option value="BLUETOOTH_LORA">BLE + LoRa</option>
        <option value="LORA_RELAY">LoRa Mesh Relay</option>
        <option value="HYBRID">Hybrid</option>
      </select>

      {/* Sort */}
      <select
        value={filters.sortBy}
        onChange={(e) => updateFilter('sortBy', e.target.value as EmergencyFilterOptions['sortBy'])}
        className="px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
      >
        <option value="created_at_desc">Newest First</option>
        <option value="created_at_asc">Oldest First</option>
        <option value="status">Sort by Status</option>
        <option value="type">Sort by Category</option>
      </select>

      <button
        type="button"
        onClick={resetFilters}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[12px] bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] text-xs font-semibold text-slate-700 dark:text-white transition-all"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Reset</span>
      </button>
    </div>
  );
};
