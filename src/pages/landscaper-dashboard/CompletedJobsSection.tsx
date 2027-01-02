import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  isCompletedJobsCollapsed,
  setCompletedJobsCollapsed,
} from '@/lib/completedJobsCollapse';

/**
 * Collapsible shell for the Completed section on the operator Jobs tab.
 * The header row stays visible at all times and shows the completed
 * jobs count. The job list tucks away when collapsed. This section
 * starts collapsed by default because it is history rather than an
 * action surface, and the operator choice is remembered per member in
 * local storage.
 */
export function CompletedJobsSection({
  count,
  children,
}: {
  count: number;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(() => isCompletedJobsCollapsed());

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    setCompletedJobsCollapsed(next);
  };

  return (
    <section className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl ring-1 ring-emerald-500/20 shadow-[0_0_25px_-10px_rgba(52,211,153,0.25)] overflow-hidden">
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="completed-jobs-body"
        className="px-5 py-4 sm:px-6 border-b border-emerald-500/15 flex min-h-[44px] w-full items-center justify-between text-left"
      >
        <span className="flex items-center gap-3">
          <span className="w-3 h-3 bg-emerald-400 rounded-full" />
          <h2 className="text-lg font-bold text-white">Completed</h2>
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-semibold">
            {count}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 text-sm text-emerald-300">
          {collapsed ? (
            <>
              Show <ChevronDown className="h-5 w-5" />
            </>
          ) : (
            <>
              Hide <ChevronUp className="h-5 w-5" />
            </>
          )}
        </span>
      </button>

      {!collapsed && <div id="completed-jobs-body">{children}</div>}
    </section>
  );
}

export default CompletedJobsSection;
