import React from 'react';

interface GlassCardProps {
  title?: string;
  subtitle?: string;
  badge?: React.ReactNode;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  title,
  subtitle,
  badge,
  headerAction,
  children,
  className = '',
}) => {
  const hasHeader = Boolean(title || subtitle || badge || headerAction);

  return (
    <section className={`glass-panel rounded-[22px] p-5 ${className}`}>
      {hasHeader && (
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4 pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div>
            {title && (
              <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-[11px] text-slate-500 dark:text-ios-secondary mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          {(badge || headerAction) && (
            <div className="flex items-center gap-2">
              {badge}
              {headerAction}
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
};
