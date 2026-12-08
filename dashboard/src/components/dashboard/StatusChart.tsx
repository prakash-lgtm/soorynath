import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { useEmergencies } from '../../context/EmergencyContext';
import { AnalyticsService } from '../../services/analyticsService';

export const StatusChart: React.FC = () => {
  const { emergencies } = useEmergencies();
  const data = AnalyticsService.getDailyTrends(emergencies, 7);

  return (
    <div className="glass-panel rounded-[22px] p-5">
      <div className="mb-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
          7-Day Response Trend
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
          Daily incoming active alerts vs resolved cases
        </p>
      </div>

      <div className="h-56 w-full min-w-0">
        <ResponsiveContainer width="100%" height={224} minWidth={0}>
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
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
            <Area type="monotone" dataKey="active" stroke="#ff453a" fill="#ff453a" fillOpacity={0.2} name="Active" />
            <Area type="monotone" dataKey="resolved" stroke="#30d158" fill="#30d158" fillOpacity={0.2} name="Resolved" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
