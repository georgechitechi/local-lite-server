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

export type DashboardConfig = {
  excludedDataBrowserTables: readonly string[];
  excludedDataBrowserColumns: readonly string[];
  allowDataBrowserCreate: boolean;
  defaultDataBrowserPageSize: number;
  foreignKeyOptionLimit: number;
  foreignKeyDisplayFields: readonly string[];
};

/**
 * Merges local project overrides (from `dashboard.config.json`) on top of
 * built-in `dashboardConfig` defaults. Any key present in `overrides` replaces
 * the corresponding default value.
 */
export function mergeDashboardConfig(
  overrides?: Partial<DashboardConfig> | null,
): DashboardConfig {
  if (!overrides || typeof overrides !== 'object') return dashboardConfig;
  return {
    excludedDataBrowserTables: Array.isArray(overrides.excludedDataBrowserTables)
      ? overrides.excludedDataBrowserTables
      : dashboardConfig.excludedDataBrowserTables,
    excludedDataBrowserColumns: Array.isArray(overrides.excludedDataBrowserColumns)
      ? overrides.excludedDataBrowserColumns
      : dashboardConfig.excludedDataBrowserColumns,
    allowDataBrowserCreate:
      typeof overrides.allowDataBrowserCreate === 'boolean'
        ? overrides.allowDataBrowserCreate
        : dashboardConfig.allowDataBrowserCreate,
    defaultDataBrowserPageSize:
      typeof overrides.defaultDataBrowserPageSize === 'number' &&
      overrides.defaultDataBrowserPageSize > 0
        ? overrides.defaultDataBrowserPageSize
        : dashboardConfig.defaultDataBrowserPageSize,
    foreignKeyOptionLimit:
      typeof overrides.foreignKeyOptionLimit === 'number' &&
      overrides.foreignKeyOptionLimit > 0
        ? overrides.foreignKeyOptionLimit
        : dashboardConfig.foreignKeyOptionLimit,
    foreignKeyDisplayFields: Array.isArray(overrides.foreignKeyDisplayFields)
      ? overrides.foreignKeyDisplayFields
      : dashboardConfig.foreignKeyDisplayFields,
  };
}

/** Filters out tables configured in `config.excludedDataBrowserTables`. */
export function filterDataBrowserTables(
  tables: string[],
  config: DashboardConfig = dashboardConfig,
): string[] {
  const excludedSet = new Set(config.excludedDataBrowserTables.map((t) => t.toLowerCase()));
  return tables.filter((t) => !excludedSet.has(t.toLowerCase()));
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

/** Returns true if `column` matches any pattern in `config.excludedDataBrowserColumns`. */
export function isDataBrowserColumnExcluded(
  column: string,
  config: DashboardConfig = dashboardConfig,
): boolean {
  return config.excludedDataBrowserColumns.some((pattern) =>
    wildcardToRegex(pattern).test(column),
  );
}
