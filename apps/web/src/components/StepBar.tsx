/** Where a balance is: free, approved for an order, or collected by the platform. */
export function StepBar({ free, approved, collected }: { free: number; approved: number; collected: number }) {
  const parts = [
    { label: 'yours', value: free, className: 'bg-[#065F46] text-white' },
    { label: 'approved', value: approved, className: 'bg-[#FDE68A] text-[#78350F]' },
    { label: 'collected', value: collected, className: 'bg-[#DCDCD6] text-[#111111]' },
  ].filter((part) => part.value > 0);
  return (
    <div className="flex h-16 gap-1">
      {parts.map((part) => (
        <div
          key={part.label}
          // Scaled up, because flex items whose shares add up to less than 1 do not fill the row.
          style={{ flexGrow: part.value * 1e7, flexBasis: 0 }}
          className={`flex min-w-[4.75rem] flex-col justify-center rounded-lg px-3 ${part.className}`}
        >
          <span className="text-lg leading-tight font-semibold tabular-nums">{part.value}</span>
          <span className="text-xs leading-tight">{part.label}</span>
        </div>
      ))}
    </div>
  );
}
