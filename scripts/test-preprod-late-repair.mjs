// Runs against the fixed local Supabase container only. Every schema and data
// change is rolled back, including the temporary show and billing setup.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

assert.equal(process.argv.length, 2, 'This test accepts no database arguments');
const host = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { encoding: 'utf8' }).trim();
assert.equal(host, 'unix:///var/run/docker.sock', 'Only the local Docker engine is supported');
assert(!process.env.DOCKER_HOST || process.env.DOCKER_HOST === host, 'A remote Docker host is not permitted');

const original = readFileSync('supabase/migrations/20261114043417_control_room_draw_publication.sql', 'utf8');
const first = original.indexOf('create or replace function public.showscore_public_class_exists');
const last = original.indexOf('create or replace function public.entry_account_quote');
assert(first >= 0 && last > first, 'Publication contract not found');
const publication = original.slice(first, last)
  .replace('create function public.mark_block_draw_generated', 'create or replace function public.mark_block_draw_generated')
  .replace('create function public.publish_block_draw', 'create or replace function public.publish_block_draw');
const repair = readFileSync('supabase/migrations/20261215024137_repair_preprod_late_entries.sql', 'utf8')
  .replace(/\bbegin;\s*/, '').replace(/commit;\s*$/, '');
let test = readFileSync('supabase/tests/entry_lifecycle.sql', 'utf8')
  .replace(/^\uFEFF/, '').replace(/^begin;\s*$/m, '').split('-- Per-horse show fees')[0];
const needle = ' select * into late_entry from public.submit_staff_late_entry(jsonb_build_object(';
assert(test.includes(needle), 'Late-entry fixture not found');
test = test.replace(needle, `
 update public.shows set late_entries_allowed=false where id=current_setting('test.show')::uuid;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000006',true);
 begin
  perform public.submit_staff_late_entry(jsonb_build_object('organization_id',current_setting('test.org'),'show_id',current_setting('test.show'),'class_id',late_class));
  raise exception 'TEST a non-staff account must not create a late entry';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.staff_uid'),true);
${needle}`);

const show = randomUUID();
const fixture = `insert into public.shows(id,organization_id,name,slug,start_date,end_date,is_public)
 values ('${show}','30000000-0000-0000-0000-000000000001','Temporary late test','${show}','2026-12-20','2026-12-20',true);`;
const args = ['exec', '-i', 'supabase_db_horseshowplatform', 'psql', '-X', '-U', 'supabase_admin', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-v', 'org_id=30000000-0000-0000-0000-000000000001',
  '-v', `show_id=${show}`, '-v', 'staff_uid=10000000-0000-0000-0000-000000000001'];
function run(input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  if (result.status !== 0) {
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || ''); process.exit(result.status ?? 1);
  }
  assert((result.stdout || '').includes('ROLLBACK'), 'The test transaction did not roll back');
}
// Reproduce the missing objects observed in preprod, inside the transaction.
const missingPreprodObjects = `
drop function if exists public.submit_staff_late_entry(jsonb);
alter table public.entries drop column if exists late_draw_placement;
alter table public.entries drop constraint if exists entries_activation_basis_check;
alter table public.entries add constraint entries_activation_basis_check check (activation_basis in ('manual','payment','preauthorization','free'));
drop policy if exists "Participants view owner membership requirements for public shows" on public.organization_external_credential_requirements;
`;
const policy = readFileSync('supabase/tests/owner_requirement_preprod_policy.sql', 'utf8').replace(/^begin;\s*$/m, '');
run(`begin;\n${missingPreprodObjects}\n${repair}\n${repair}\n${policy}`);
run(`begin;\n${missingPreprodObjects}\n${publication}\n${repair}\n${fixture}\n${test}\nrollback;`);
console.log('PASS: owner-policy privacy, late-entry authorization, optional fees, scratch accounting and draw publication; all rolled back.');
