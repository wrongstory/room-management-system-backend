import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { parse } = createRequire(import.meta.url)('@pgsql/parser/v17');
const read = (file) => readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r\n', '\n');
const signature = 'private.assignment_commit_impact_at(date,timestamptz)';
const migration = read('20261208002539_assignment_room_read_performance.sql');

function impactBody(sql) {
  const definition = sql.split('function private.assignment_commit_impact_at(')[1];
  return definition.split('as $$')[1].split('$$;')[0];
}

// Rebuild the previous version from its actual immutable migration inputs.
function previousBody() {
  let body = impactBody(read('20260903141742_assignment_commit.sql'));
  const overdue = read('20261001064101_cleaning_overdue_commit_planning.sql');
  const metadata = read('20261002074234_assignment_target_read_metadata.sql');
  const changes = overdue.split("('" + signature + "',").slice(1).map((change) => {
    const [, before, after] = change.match(/^\s*E'((?:''|[^'])*)',\s*E'((?:''|[^'])*)',1\)/);
    return [before, after].map((clause) => clause.replaceAll("''", "'").replaceAll('\\n', '\n'));
  });
  const [, before, after] = metadata.split("('" + signature + "',")[1]
    .match(/^\s*\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/);
  for (const [from, to] of [...changes, [before, after]]) {
    expect(body.split(from)).toHaveLength(2);
    body = body.replace(from, () => to);
  }
  return body;
}

async function candidateReads(body) {
  const reads = [];
  const statement = /select\s+(coalesce\(jsonb_agg[\s\S]*?)\s+into\s+([\w,\s]+?)\s+(from private\.assignment_commit_candidates_at\([^)]*\) candidate[^;]*);/gi;
  for (const [, projections, variables, from] of body.matchAll(statement)) {
    const ast = (await parse('select ' + projections + ' ' + from)).stmts[0].stmt.SelectStmt;
    const normalized = JSON.parse(JSON.stringify(ast, (key, value) => key === 'location' ? undefined : value));
    reads.push({ variables: variables.split(',').map((v) => v.trim()), stmt: normalized });
  }
  return reads;
}

describe('assignment impact single candidate scan (source only)', () => {
  it('pins the complete previously deployed PL/pgSQL body as the upgrade precondition', () => {
    const hash = createHash('sha256').update(previousBody()).digest('hex');
    expect(migration).toContain("is distinct from '" + hash + "'");
  });

  it('retains every JSON argument, key, array order, empty fallback and eligibility predicate', async () => {
    const old = await candidateReads(previousBody());
    const body = impactBody(migration);
    expect(body.match(/\bprivate\.assignment_commit_candidates_at\(/gi)).toHaveLength(1);
    const reads = await candidateReads(body);
    expect(reads).toHaveLength(1);
    const [{ variables, stmt }] = reads;
    expect(old).toHaveLength(4);
    expect(variables).toEqual(old.flatMap((read) => read.variables));
    expect(stmt.targetList).toHaveLength(4);
    expect(stmt.whereClause).toBeUndefined();

    for (const [index, { stmt: previous }] of old.entries()) {
      expect(stmt.fromClause).toEqual(previous.fromClause);
      const target = stmt.targetList[index].ResTarget.val;
      const aggregate = target.CoalesceExpr.args[0].FuncCall;
      expect(aggregate.agg_filter).toEqual(previous.whereClause);
      delete aggregate.agg_filter;
      expect(target).toEqual(previous.targetList[0].ResTarget.val);
    }
  });
});
