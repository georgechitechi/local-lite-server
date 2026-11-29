/**
 * Central configuration for the local-lite-server dashboard.
 * Add or adjust UI defaults and exclusions here.
 */
export const dashboardConfig = {
  /** Tables hidden from the Data Browser table selector. */
  excludedDataBrowserTables: [
    'audit_logs',
    'profiles',
    'payment_message_receipts',
    'gallery_images',
    'reminder_logs'
  ] as readonly string[],

  /**
   * Columns hidden from the Data Browser table view (supports `*` wildcards,
   * e.g. `'business_id'`, `'*_id'`, `'internal_*'`).
   */
  excludedDataBrowserColumns: ['*_id', '*_at', 'metadata', 'message_templates'] as readonly string[],

  /** Whether the "+ Insert Row" button is enabled in the Data Browser. */
  allowDataBrowserCreate: false,

  /** Default rows per page in the Data Browser. */
  defaultDataBrowserPageSize: 10,

  /** Max referenced rows fetched for `*_id` foreign-key dropdowns. */
  foreignKeyOptionLimit: 200,

  /** Candidate column names (in priority order) used as labels in `*_id` dropdowns. */
  foreignKeyDisplayFields: [
    'name',
    'title',
    'label',
    'full_name',
    'email',
    'username',
    'code',
    'slug',
    'number',
    'house_number',
    'unit_number',
    'reference',
    'description',
  ] as readonly string[],
} as const;

const excludedSet = new Set(
  dashboardConfig.excludedDataBrowserTables.map((t) => t.toLowerCase()),
);

/** Filters out tables configured in `dashboardConfig.excludedDataBrowserTables`. */
export function filterDataBrowserTables(tables: string[]): string[] {
  return tables.filter((t) => !excludedSet.has(t.toLowerCase()));
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

const excludedColumnPatterns = dashboardConfig.excludedDataBrowserColumns.map(wildcardToRegex);

/** Returns true if `column` matches any pattern in `excludedDataBrowserColumns`. */
export function isDataBrowserColumnExcluded(column: string): boolean {
  return excludedColumnPatterns.some((re) => re.test(column));
}
