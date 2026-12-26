import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { BarChart3, Download } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { AnalyticsService } from '../../services/analyticsService';
import { GlassCard } from '../common/GlassCard';

export const AnalyticsDashboard: React.FC = () => {
  const { emergencies, kpis } = useEmergencies();

  const dailyTrends = AnalyticsService.getDailyTrends(emergencies, 14);
  const categoryData = AnalyticsService.getCategoryBreakdown(emergencies);
  const methodData = AnalyticsService.getMethodBreakdown(emergencies);

  const handleExportCsv = () => {
    const csv = AnalyticsService.exportToCsv(emergencies);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sorynth_emergencies_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#FF5500]/15 border border-[#FF5500]/35 flex items-center justify-center text-[#FF5500]">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Operational Analytics &amp; Export
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              14-day incident volume, transport channel split, and CSV compliance exports
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_6px_16px_-4px_rgba(255,85,0,0.5)] transition-all"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export CSV ({emergencies.length})</span>
        </button>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="glass-panel rounded-[18px] p-4">
          <span className="text-[11px] text-slate-500 dark:text-ios-secondary uppercase font-semibold">
            Total Incidents
          </span>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {kpis.totalEmergencies}
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <span className="text-[11px] text-slate-500 dark:text-ios-secondary uppercase font-semibold">
            Resolution Rate
          </span>
          <p className="text-2xl font-extrabold text-ios-green mt-1">
            {kpis.totalEmergencies > 0
              ? `${Math.round((kpis.resolvedEmergencies / kpis.totalEmergencies) * 100)}%`
              : '0%'}
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <span className="text-[11px] text-slate-500 dark:text-ios-secondary uppercase font-semibold">
            Avg Acknowledge
          </span>
          <p className="text-2xl font-extrabold text-ios-orange mt-1">
            {kpis.averageResponseTimeMinutes} min
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <span className="text-[11px] text-slate-500 dark:text-ios-secondary uppercase font-semibold">
            Active Mesh Nodes
          </span>
          <p className="text-2xl font-extrabold text-ios-cyan mt-1">
            {kpis.verifiedRelayNodes}
          </p>
        </div>
      </div>

      {/* 14-day Area Chart */}
      <GlassCard title="14-Day Emergency Volume Trend" subtitle="Active vs resolved dispatches">
        <div className="h-64 w-full min-w-0">
          <ResponsiveContainer width="100%" height={256} minWidth={0}>
            <AreaChart data={dailyTrends} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(150,150,160,0.12)" />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#98989d' }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#98989d' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgba(22, 22, 25, 0.92)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: '12px',
                  fontSize: '12px',
                  color: '#fff',
                }}
              />
              <Area type="monotone" dataKey="total" stroke="#0a84ff" fill="#0a84ff" fillOpacity={0.18} name="Total" />
              <Area type="monotone" dataKey="resolved" stroke="#30d158" fill="#30d158" fillOpacity={0.18} name="Resolved" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard title="Category Breakdown">
          <div className="h-60 w-full min-w-0">
            <ResponsiveContainer width="100%" height={240} minWidth={0}>
              <BarChart data={categoryData} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#98989d' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#98989d' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'rgba(22, 22, 25, 0.92)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#fff',
                  }}
                />
                <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                  {categoryData.map((entry, idx) => (
                    <Cell key={`bar-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </GlassCard>

        <GlassCard title="Communication Transport Mix">
          <div className="h-60 w-full flex flex-col sm:flex-row items-center gap-4">
            <div className="w-full sm:w-1/2 h-48 min-w-0">
              <ResponsiveContainer width="100%" height={192} minWidth={0}>
                <PieChart>
                  <Pie data={methodData} dataKey="count" nameKey="name" innerRadius={42} outerRadius={72} paddingAngle={3}>
                    {methodData.map((m, idx) => (
                      <Cell key={`pie-${idx}`} fill={m.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'rgba(22, 22, 25, 0.92)',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="w-full sm:w-1/2 space-y-2 text-xs">
              {methodData.map((m) => (
                <div key={m.name} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: m.color }} />
                    <span className="text-slate-700 dark:text-slate-200">{m.name}</span>
                  </div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {m.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
