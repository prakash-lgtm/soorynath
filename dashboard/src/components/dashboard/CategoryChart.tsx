import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from 'recharts';
import { useEmergencies } from '../../context/EmergencyContext';
import { AnalyticsService } from '../../services/analyticsService';

export const CategoryChart: React.FC = () => {
  const { emergencies } = useEmergencies();
  const data = AnalyticsService.getCategoryBreakdown(emergencies);

  return (
    <div className="glass-panel rounded-[22px] p-5">
      <div className="mb-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
          Incidents by Category
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
          Distribution across medical, fire, accident & stranded reports
        </p>
      </div>

      <div className="h-56 w-full min-w-0">
        <ResponsiveContainer width="100%" height={224} minWidth={0}>
          <BarChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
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
              {data.map((entry, idx) => (
                <Cell key={`cat-${idx}`} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
