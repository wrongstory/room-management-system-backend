// Static verification only. Actual behavior is exercised in the release pgTAP suite.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const load = file => readFileSync('supabase/' + file, 'utf8').replaceAll('\r\n', '\n');
const sql = load('migrations/20261220081639_cleaning_history_search.sql');
const fixture = load('tests/cleaning_submission_completion.sql');
const tables = ['submission_completions', 'cleaning_revisions', 'cleaning_revision_photos',
  'submission_bonus_decisions', 'submission_pay_adjustments'];

describe('#716 completed cleaning contract', () => {
  it.each([15, 17])('parses DDL and release cases on PostgreSQL %i', async version => {
    const { parse } = require(`@pgsql/parser/v${version}`);
    const { stmts } = await parse(sql);
    const added = stmts.filter(({ stmt }) => stmt.CreateStmt)
      .map(({ stmt }) => stmt.CreateStmt.relation.relname);
    expect(added.sort()).toEqual([...tables].sort());
    const tests = (await parse(fixture)).stmts;
    expect(tests.at(-1).stmt.TransactionStmt.kind).toBe('TRANS_STMT_ROLLBACK');
    expect(fixture).toContain('pg_temp.test_cleaning_submission_settled_transfer(');
    expect(fixture).toContain('pg_temp.check_cleaning_revision(');
  });

  it('keeps the list retention projection for original and revised photos separate from expiry checks', () => {
    const history = load('migrations/20260919140724_cleaning_history_projection.sql');
    const search = sql.match(/create function public\.search_cleaning_history\([\s\S]*?\n\$\$;/)[0];
    const projection = source => source.match(/count\(\*\)::integer as photo_count[\s\S]*?end as expires_at/)[0];
    // #363 pinned the legacy fallback to one statement clock. Retention-v2 has its own stored status.
    expect(search).toContain('v_as_of timestamptz := statement_timestamp()');
    expect(projection(search)).toBe(projection(history).replaceAll('clock_timestamp()', 'v_as_of'));
    expect(search).toContain('where original.submission_id=s.id and latest.revision is null');
    expect(search).toContain('where changed.submission_id=s.id and changed.revision=latest.revision');
    expect(sql).toContain("when r.expires_at<=statement_timestamp() then 'expired'");
    expect(sql).toContain("when ret.expires_at<=clock_timestamp() then 'expired'");
  });

  it('declares revision media volatility and the UUID set explicitly for strict lint', () => {
    const media = sql.split('create function private.cleaning_revision_media(p_changes jsonb)')[1]
      .split('end $$;')[0];
    // jsonb_build_object is STABLE. The empty set must not rely on a text assignment cast.
    expect(media).toMatch(/language plpgsql stable set search_path=''/);
    expect(media).toMatch(/seen uuid\[\]\s*:=\s*array\[\]::uuid\[\]/);
    expect(media).toContain('if photo_id=any(seen) then');
    expect(media).toContain('seen:=array_append(seen,photo_id)');
  });

  it('keeps originals immutable and exposes only the four service commands/queries', () => {
    for (const name of tables) {
      expect(sql).toContain('alter table private.' + name + ' enable row level security');
      expect(sql).toContain('before update or delete on private.' + name);
    }
    expect(sql).not.toMatch(/(?:update|delete from) public\.(?:earnings|payroll_cycles|payroll_adjustments|inspection_decisions)\b/i);
    const grants = [...sql.matchAll(/grant execute on function public\.(\w+)\([^)]*\)\s+to service_role;/g)];
    expect(grants.map(m => m[1]).sort()).toEqual(['adjust_cleaning_submission_pay',
      'complete_cleaning_submission_with_session', 'revise_completed_cleaning', 'search_cleaning_history']);
    expect(sql).not.toMatch(/grant\s+.*\bto\s+(?:public|authenticated|anon)\b/i);
  });

  it('anchors notification edits exactly once and keeps existing review requests for rework', () => {
    const previous = load('migrations/20260911015919_notification_catalog_grouping_writers.sql');
    const anchors = [...sql.matchAll(/constant text:=\$fragment\$(.+?)\$fragment\$/g)];
    expect(anchors).toHaveLength(2);
    for (const [, target] of anchors) expect(previous.split(target)).toHaveLength(2);
    const payroll = sql.match(/payroll_emit constant text:='([^']+)';/)[1];
    expect(previous.split(payroll)).toHaveLength(2);
    expect(sql).toContain("s.version<>1 or t.cleaning_kind='reclean'");
    expect(sql).toContain('private.submission_completions where submission_id=s.id');
    expect(sql).toContain("reason_code='performer_transfer_in'");
  });

  it('keeps one payment basis and both optimistic locks on top of the existing adjustment ledger', () => {
    expect(sql.match(/insert into public\.earnings\(/g)).toHaveLength(1);
    expect(sql).toContain("a.field_completed_at at time zone 'Asia/Seoul'");
    expect(sql).toContain('current_revision is distinct from p_expected_revision');
    expect(sql).toContain('prior_amount is distinct from p_expected_amount');
    expect(sql).toContain("(before_pay->>'payRevision')::bigint is distinct from p_expected_pay_revision");
    expect(sql).toContain('public.record_payroll_correction(actor.id,original.id,null,delta');
    expect(sql).toContain('p_at<private.cleaning_revision_deadline(s.submitted_at)');
    expect(sql).toContain('private.performer_workflow_owner(attempt.id,attempt.maid_profile_id)=actor.id');
    expect(sql).toContain("replay:=replay-'pay'");
  });
});
