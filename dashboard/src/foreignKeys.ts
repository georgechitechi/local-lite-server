import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './api';
import { type DashboardConfig, dashboardConfig } from './config';

export interface ForeignKeyOption {
  id: string;
  label: string;
}

/**
 * Resolves a `*_id` column name to a matching table name from `availableTables`.
 * Returns `null` if the column is not a foreign-key style name or no table matches.
 */
export function resolveReferencedTable(
  columnName: string,
  availableTables: string[],
): string | null {
  if (!columnName.endsWith('_id') || columnName === 'id') return null;
  const stem = columnName.slice(0, -3).toLowerCase();
  if (!stem) return null;

  const candidates = [stem, `${stem}s`];
  if (/(?:s|x|z|ch|sh)$/.test(stem)) {
    candidates.push(`${stem}es`);
  }
  if (/[^aeiou]y$/.test(stem)) {
    candidates.push(`${stem.slice(0, -1)}ies`);
  }

  const byLower = new Map(availableTables.map((t) => [t.toLowerCase(), t]));
  for (const candidate of candidates) {
    const match = byLower.get(candidate);
    if (match) return match;
  }
  return null;
}

/** Formats a referenced table row into a readable dropdown option label. */
export function formatForeignRowLabel(
  row: Record<string, any>,
  config: DashboardConfig = dashboardConfig,
): string {
  const id = String(row.id ?? '');
  for (const field of config.foreignKeyDisplayFields) {
    const val = row[field];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      const text = String(val).trim();
      return text.length > 48 ? `${text.slice(0, 45)}...` : text;
    }
  }
  return id;
}

/**
 * Loads dropdown options for any `*_id` columns in `fields` that map to a table
 * in `availableTables`.
 */
export function useForeignKeyOptions(
  fields: Record<string, string>,
  availableTables: string[],
  token: string,
  enabled: boolean,
  config: DashboardConfig = dashboardConfig,
) {
  const refTablesByCol = useMemo(() => {
    const map: Record<string, string> = {};
    for (const col of Object.keys(fields)) {
      if (col === 'id' || col === 'updated_at' || col === 'deleted') continue;
      const ref = resolveReferencedTable(col, availableTables);
      if (ref) map[col] = ref;
    }
    return map;
  }, [fields, availableTables]);

  const uniqueRefTables = useMemo(
    () => Array.from(new Set(Object.values(refTablesByCol))),
    [refTablesByCol],
  );

  const [optionsByTable, setOptionsByTable] = useState<Record<string, ForeignKeyOption[]>>({});
  const [loadingByTable, setLoadingByTable] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!enabled || uniqueRefTables.length === 0) return;
    let cancelled = false;

    for (const refTable of uniqueRefTables) {
      setLoadingByTable((prev) => ({ ...prev, [refTable]: true }));
      apiFetch<{ rows: Array<Record<string, any>> }>(
        `/api/rows?table=${encodeURIComponent(refTable)}&limit=${config.foreignKeyOptionLimit}&offset=0&includeDeleted=0`,
        token,
      )
        .then((res) => {
          if (cancelled) return;
          const opts = (res.rows ?? []).map((r) => ({
            id: String(r.id),
            label: formatForeignRowLabel(r, config),
          }));
          setOptionsByTable((prev) => ({ ...prev, [refTable]: opts }));
        })
        .catch(() => {
          if (cancelled) return;
          setOptionsByTable((prev) => ({ ...prev, [refTable]: prev[refTable] ?? [] }));
        })
        .finally(() => {
          if (cancelled) return;
          setLoadingByTable((prev) => ({ ...prev, [refTable]: false }));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [enabled, token, uniqueRefTables, config]);

  return { refTablesByCol, optionsByTable, loadingByTable };
}
