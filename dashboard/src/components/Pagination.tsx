import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationProps {
  page: number; // 0-indexed
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  pageSizeOptions?: number[];
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50],
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const start = total === 0 ? 0 : safePage * pageSize + 1;
  const end = Math.min(total, (safePage + 1) * pageSize);

  const pages: Array<number | 'ellipsis'> = [];
  if (totalPages <= 7) {
    for (let i = 0; i < totalPages; i++) pages.push(i);
  } else {
    pages.push(0);
    if (safePage > 2) pages.push('ellipsis');
    const lo = Math.max(1, safePage - 1);
    const hi = Math.min(totalPages - 2, safePage + 1);
    for (let i = lo; i <= hi; i++) pages.push(i);
    if (safePage < totalPages - 3) pages.push('ellipsis');
    pages.push(totalPages - 1);
  }

  return (
    <div className="mt-4 flex flex-row items-center justify-between gap-2 border-t border-[#1f2b40] pt-3.5 text-xs text-[#8a9bb5]">
      <div className="flex items-center gap-3">
        <span className="hidden whitespace-nowrap sm:inline">
          Showing <strong className="text-[#e6edf7]">{start}</strong>–
          <strong className="text-[#e6edf7]">{end}</strong> of{' '}
          <strong className="text-[#e6edf7]">{total}</strong>
        </span>
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5 whitespace-nowrap">
            <span>Rows:</span>
            <select
              className="rounded-lg border border-[#1f2b40] bg-[#0c121e] px-2 py-0.5 text-xs text-[#e6edf7] outline-none focus:border-[#38bdf8]"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          disabled={safePage === 0}
          onClick={() => onPageChange(0)}
          aria-label="First page"
          className="hidden h-7 w-7 items-center justify-center rounded-lg border border-[#1f2b40] bg-[#0c121e] text-[#e6edf7] transition hover:border-[#38bdf8] disabled:cursor-not-allowed disabled:opacity-40 sm:inline-flex"
        >
          <ChevronsLeft size={13} />
        </button>
        <button
          type="button"
          disabled={safePage === 0}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#1f2b40] bg-[#0c121e] text-[#e6edf7] transition hover:border-[#38bdf8] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft size={13} />
        </button>

        <span className="px-2 text-xs font-medium text-[#e6edf7] sm:hidden">
          {safePage + 1} / {totalPages}
        </span>

        {pages.map((p, idx) =>
          p === 'ellipsis' ? (
            <span key={`e-${idx}`} className="hidden px-1.5 text-[#8a9bb5] sm:inline">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              className={`hidden h-7 min-w-[28px] items-center justify-center rounded-lg border px-2 text-xs font-medium transition sm:inline-flex ${
                p === safePage
                  ? 'border-[#38bdf8] bg-[#38bdf8]/15 text-[#38bdf8]'
                  : 'border-[#1f2b40] bg-[#0c121e] text-[#e6edf7] hover:border-[#38bdf8]'
              }`}
            >
              {p + 1}
            </button>
          ),
        )}

        <button
          type="button"
          disabled={safePage + 1 >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#1f2b40] bg-[#0c121e] text-[#e6edf7] transition hover:border-[#38bdf8] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight size={13} />
        </button>
        <button
          type="button"
          disabled={safePage + 1 >= totalPages}
          onClick={() => onPageChange(totalPages - 1)}
          aria-label="Last page"
          className="hidden h-7 w-7 items-center justify-center rounded-lg border border-[#1f2b40] bg-[#0c121e] text-[#e6edf7] transition hover:border-[#38bdf8] disabled:cursor-not-allowed disabled:opacity-40 sm:inline-flex"
        >
          <ChevronsRight size={13} />
        </button>
      </div>
    </div>
  );
}
