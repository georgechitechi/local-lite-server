import type { ReactNode } from 'react';

interface PageCardProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function PageCard({
  title,
  subtitle,
  icon,
  actions,
  children,
  className = '',
}: PageCardProps) {
  return (
    <section
      className={`rounded-2xl border border-[#1f2b40] bg-[#111927] p-5 shadow-sm ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2b40] pb-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && <span className="text-[#38bdf8]">{icon}</span>}
          <div className="min-w-0">
            <h2 className="m-0 text-[15px] font-semibold text-[#e6edf7]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#8a9bb5]">{subtitle}</p>
            )}
          </div>
        </div>
        {actions && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        )}
      </div>
      <div>{children}</div>
    </section>
  );
}
