export default {
  /** Tables hidden from the Data Browser table selector. */
  excludedDataBrowserTables: ['audit_logs'],

  /** Columns hidden from the Data Browser table view (supports `*` wildcards). */
  excludedDataBrowserColumns: ['*_id'],

  /** Whether the "+ Insert Row" button is enabled in the Data Browser. */
  allowDataBrowserCreate: false,

  /** Default rows per page in the Data Browser. */
  defaultDataBrowserPageSize: 25,

  /** Max referenced rows fetched for `*_id` foreign-key dropdowns. */
  foreignKeyOptionLimit: 200,
};
