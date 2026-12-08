import React from 'react';
import { Radio, Inbox, ShieldCheck, Search } from 'lucide-react';

interface EmptyStateProps {
  type?: 'emergencies' | 'network' | 'search' | 'default' | string;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  type = 'default',
  title,
  description,
  action,
}) => {
  const Icon =
    type === 'emergencies'
      ? Radio
      : type === 'network'
      ? ShieldCheck
      : type === 'search'
      ? Search
      : Inbox;

  return (
    <div className="glass-panel rounded-[22px] p-10 text-center flex flex-col items-center justify-center max-w-xl mx-auto">
      <div className="w-14 h-14 rounded-2xl bg-ios-blue/10 border border-ios-blue/20 flex items-center justify-center text-ios-blue mb-4">
        <Icon className="w-7 h-7" />
      </div>
      <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
        {title}
      </h3>
      <p className="text-xs text-slate-500 dark:text-ios-secondary mt-1.5 max-w-md leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
};
