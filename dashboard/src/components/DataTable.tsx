import { useState, type ReactNode } from 'react';
import { Inbox } from 'lucide-react';
import { Pagination } from './Pagination';

export interface Column<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  className?: string;
  render: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: ReactNode;
  /** Built-in client-side pagination when `serverTotal` is not provided. */
  paginate?: boolean;
  defaultPageSize?: number;
  /** Controlled / server-side pagination props */
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyIcon,
  paginate = true,
  defaultPageSize = 10,
  page: controlledPage,
  pageSize: controlledPageSize,
  total: serverTotal,
  onPageChange,
  onPageSizeChange,
}: DataTableProps<T>) {
  const [localPage, setLocalPage] = useState(0);
  const [localPageSize, setLocalPageSize] = useState(defaultPageSize);

  const isServerPaginated = serverTotal !== undefined && onPageChange !== undefined;
  const pageSize = controlledPageSize ?? localPageSize;
  const total = serverTotal ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = controlledPage ?? localPage;
  const page = Math.min(Math.max(0, rawPage), totalPages - 1);

  const visibleRows = isServerPaginated
    ? rows
    : paginate
      ? rows.slice(page * pageSize, page * pageSize + pageSize)
      : rows;

  const handlePageChange = (next: number) => {
    if (onPageChange) onPageChange(next);
    else setLocalPage(next);
  };

  const handlePageSizeChange = (next: number) => {
    if (onPageSizeChange) onPageSizeChange(next);
    else {
      setLocalPageSize(next);
      setLocalPage(0);
    }
  };

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-[#1f2b40] bg-[#0c121e]/50">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#1f2b40] bg-[#0c121e]/90">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`whitespace-nowrap px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a9bb5] ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.className ?? ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1f2b40]/60">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center">
                  <div className="mx-auto flex max-w-xs flex-col items-center gap-1.5 text-[#8a9bb5]">
                    <div className="mb-1 rounded-full border border-[#1f2b40] bg-[#111927] p-2.5 text-[#38bdf8]">
                      {emptyIcon ?? <Inbox size={18} />}
                    </div>
                    <div className="text-sm font-medium text-[#e6edf7]">
                      {emptyTitle}
                    </div>
                    {emptyDescription && (
                      <div className="text-xs text-[#8a9bb5]">
                        {emptyDescription}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => (
                <tr
                  key={rowKey(row, idx)}
                  className="transition-colors hover:bg-[#162033]/55"
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-3.5 py-2.5 align-middle text-[#e6edf7] ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      } ${col.className ?? ''}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {(paginate || isServerPaginated) && total > 0 && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={handlePageChange}
          onPageSizeChange={
            isServerPaginated && !onPageSizeChange ? undefined : handlePageSizeChange
          }
        />
      )}
    </div>
  );
}
