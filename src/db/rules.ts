import { loadModuleObject, resolveProjectFile } from '../core/resolve.js';

export interface RuleContext {
  isAdmin: boolean;
  userId?: string;
}

export type RowPredicate = ((
  ctx: RuleContext,
  row: Record<string, any>,
) => boolean | Promise<boolean>) & { __rulePreset?: RulePreset };

export type RulePreset =
  'authenticated' | 'owner' | `owner:${string}` | 'admin' | 'none';

export type RuleExpression = RowPredicate | RulePreset;

export interface TableRuleInput {
  read?: RuleExpression;
  write?: RuleExpression;
  delete?: RuleExpression;
}

export interface TableRule {
  read?: RowPredicate;
  write?: RowPredicate;
  delete?: RowPredicate;
}

export type RulesInputDictionary = Record<string, TableRuleInput | RulePreset>;
export type RulesDictionary = Record<string, TableRule>;

function withPreset(preset: RulePreset, fn: RowPredicate): RowPredicate {
  fn.__rulePreset = preset;
  return fn;
}

function compileRule(
  expr: RuleExpression | undefined,
): RowPredicate | undefined {
  if (!expr) return undefined;
  if (typeof expr === 'function') return expr;
  if (expr === 'authenticated')
    return withPreset(expr, (ctx) => ctx.isAdmin || Boolean(ctx.userId));
  if (expr === 'admin') return withPreset(expr, (ctx) => ctx.isAdmin);
  if (expr === 'none') return withPreset(expr, () => false);
  if (expr === 'owner') {
    return withPreset(
      expr,
      (ctx, row) =>
        ctx.isAdmin ||
        (Boolean(ctx.userId) &&
          (row.owner_id != null
            ? row.owner_id === ctx.userId
            : row.user_id === ctx.userId)),
    );
  }
  if (expr.startsWith('owner:')) {
    const col = expr.slice(6).trim();
    return withPreset(
      expr,
      (ctx, row) =>
        ctx.isAdmin || (Boolean(ctx.userId) && row[col] === ctx.userId),
    );
  }
  throw new Error(`Unknown rule preset "${String(expr)}".`);
}

export function normalizeRules(input: RulesInputDictionary): RulesDictionary {
  const out: RulesDictionary = {};
  for (const [table, entry] of Object.entries(input)) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      const fn = compileRule(entry);
      out[table] = { read: fn, write: fn, delete: fn };
    } else {
      out[table] = {
        read: compileRule(entry.read),
        write: compileRule(entry.write),
        delete: compileRule(entry.delete),
      };
    }
  }
  return out;
}

export function defineRules(rules: RulesInputDictionary): RulesDictionary {
  return normalizeRules(rules);
}

export function resolveRulesFile(
  explicit?: string,
  cwd = process.cwd(),
): string | null {
  return resolveProjectFile(
    explicit,
    'RULES_PATH',
    ['rules.mjs', 'src/rules.ts', 'rules.ts'],
    cwd,
  );
}

export function resolveOwnerColumn(
  preset: RulePreset,
  hasColumn: (col: string) => boolean,
): string | null {
  if (preset === 'owner') {
    return hasColumn('owner_id')
      ? 'owner_id'
      : hasColumn('user_id')
        ? 'user_id'
        : null;
  }
  if (preset.startsWith('owner:')) {
    const col = preset.slice(6).trim();
    return hasColumn(col) ? col : null;
  }
  return null;
}

export async function loadRulesFile(file: string): Promise<RulesDictionary> {
  const mod = await loadModuleObject<RulesInputDictionary>(
    file,
    'must export default an object of { table: { read?, write?, delete? } }.',
  );
  return normalizeRules(mod);
}
