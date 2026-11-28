import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';

export interface PaletteItem {
  id: string;
  label: string;
  category: string;
  icon?: ReactNode;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: PaletteItem[];
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length ? (i - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#020617]/70 px-4 pt-24 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#1f2b40] bg-[#0c121e] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[#1f2b40] px-4 py-3">
          <Search size={16} className="text-[#8a9bb5]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to page, table, command, or lens..."
            className="w-full bg-transparent text-sm text-[#e6edf7] outline-none placeholder:text-[#8a9bb5]"
          />
          <kbd className="rounded border border-[#1f2b40] bg-[#111927] px-1.5 py-0.5 text-[10px] text-[#8a9bb5]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#8a9bb5]">
              No matching results
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.onSelect();
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition ${
                  idx === activeIndex
                    ? 'bg-[#38bdf8]/15 text-[#e6edf7]'
                    : 'text-[#8a9bb5] hover:bg-[#111927]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-[#38bdf8]">{item.icon}</span>
                  <span className="font-medium text-[#e6edf7]">{item.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] uppercase tracking-wider text-[#8a9bb5]">
                    {item.category}
                  </span>
                  {idx === activeIndex && (
                    <CornerDownLeft size={12} className="text-[#38bdf8]" />
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
