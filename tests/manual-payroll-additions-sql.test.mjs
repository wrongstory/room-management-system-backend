import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../supabase/migrations/20261206082653_manual_payroll_additions.sql', import.meta.url), 'utf8');
const column = node => node.ColumnRef.fields[0].String.sval;
const operator = expression => expression.name[0].String.sval;
const reasonCodes = [
  'earning_correction', 'adjustment_correction', 'earning_reversal',
  'adjustment_reversal', 'late_earning_carry', 'MANUAL_PAYROLL_ADDITION',
];

describe('manual payroll ledger SQL constraints', () => {
  it.each([15,17])('keeps a closed reason enum and requires exactly one entitlement root (PostgreSQL %i)', async version => {
    const { stmts } = await require(`@pgsql/parser/v${version}`).parse(source);
    const checks = new Map(stmts.flatMap(({stmt}) => (stmt.AlterTableStmt?.cmds ?? [])
      .map(command => command.AlterTableCmd?.def?.Constraint)
      .filter(constraint => constraint?.contype === 'CONSTR_CHECK')
      .map(constraint => [constraint.conname, constraint.raw_expr])));

    const discriminator = checks.get('payroll_adjustments_reason_kind_check').BoolExpr;
    expect(discriminator.boolop).toBe('OR_EXPR');
    const allowed = discriminator.args.map(branch => {
      expect(branch.BoolExpr.boolop).toBe('AND_EXPR');
      const comparison = branch.BoolExpr.args[0].A_Expr;
      expect([column(comparison.lexpr), operator(comparison)]).toEqual(['reason_code','=']);
      return comparison.rexpr.A_Const.sval.sval;
    });
    expect(allowed.sort()).toEqual([...reasonCodes].sort());

    const roots = checks.get('payroll_adjustments_entitlement_root_check').A_Expr;
    expect(operator(roots)).toBe('=');
    expect(roots.lexpr.FuncCall.funcname[0].String.sval).toBe('num_nonnulls');
    expect(roots.lexpr.FuncCall.args.map(column)).toEqual(['root_earning_id','manual_addition_id']);
    expect(roots.rexpr.A_Const.ival.ival).toBe(1);
  });
});
