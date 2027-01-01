'use client';

export interface PlanningChecklistEntry {
  id: string;
  label: string;
  done: boolean;
}

export function planningChecklistElementId(id: string): string {
  return 'planning-check-' + id;
}

export function firstUncheckedPlanningItem<T extends { done: boolean }>(items: readonly T[]): T | undefined {
  return items.find(item => !item.done);
}

export function PlanningNextStep({ items }: { items: readonly PlanningChecklistEntry[] }) {
  const item = firstUncheckedPlanningItem(items);
  if (!item) return null;
  const targetId = planningChecklistElementId(item.id);
  return (
    <button
      type="button"
      aria-controls={targetId}
      onClick={() => {
        const target = document.getElementById(targetId);
        if (!target) return;
        const reduced = typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
        target.focus({ preventScroll: true });
      }}
      className="flex items-center justify-between gap-3 w-full min-h-[48px] -mt-[8px] mb-[16px] px-[12px] py-[10px] border-0 rounded-[12px] bg-[#EEF5F6] hover:bg-[#E2EFF1] text-left [font-family:inherit] text-[15px] leading-[22px] cursor-pointer text-[#0B6478] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B6478]"
    >
      <span className="flex-1 min-w-0 [overflow-wrap:anywhere] font-semibold">
        <span className="text-[#5A6B72] font-normal">{'Дальше: '}</span>
        {item.label}
      </span>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        className="w-5 h-5 shrink-0">
        <path d="M12 5v14m-7-7 7 7 7-7" />
      </svg>
    </button>
  );
}
