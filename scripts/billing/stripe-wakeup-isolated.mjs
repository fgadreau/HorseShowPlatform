// Runs only against a new, network-isolated PostgreSQL container. No Supabase
// project or existing local database is contacted or modified.
import {execFileSync, spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

if (process.env.DOCKER_HOST && !process.env.DOCKER_HOST.startsWith('unix://')) {
  throw new Error('A local Docker socket is required.');
}
const dockerHost = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {encoding: 'utf8'}).trim();
if (!dockerHost.startsWith('unix://')) throw new Error('A local Docker context is required.');
const migrations = readdirSync('supabase/migrations').filter(name => name.endsWith('_stripe_preprod_event_wakeup.sql'));
if (migrations.length !== 1) throw new Error('Expected exactly one Stripe wakeup migration.');
const migration = readFileSync(`supabase/migrations/${migrations[0]}`, 'utf8');
const rollback = readFileSync('scripts/billing/preprod-stripe-wakeup-rollback.sql', 'utf8');
const name = `hsp-stripe-wake-${randomUUID().slice(0, 12)}`;
const image = 'public.ecr.aws/supabase/postgres:17.6.1.155';
const sql = input => execFileSync('docker', ['exec', '-i', name, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']});

const setup = `
create schema cron;
create table cron.job (jobid bigint generated always as identity primary key, jobname text unique, schedule text, command text, active boolean default true);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language plpgsql as $$
declare result bigint; begin
 insert into cron.job(jobname,schedule,command) values(p_name,p_schedule,p_command)
 on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid into result;
 return result;
end $$;
create schema net;
create table net.test_requests (id bigint generated always as identity primary key, url text);
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
 headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 2000) returns bigint language plpgsql as $$
declare result bigint; begin
 if current_setting('test.fail_http',true)='yes' then raise exception 'simulated net failure'; end if;
 assert headers->>'Authorization' = 'Bearer ' || repeat('x',40), 'worker authentication not forwarded';
 assert timeout_milliseconds=230000, 'unexpected HTTP timeout';
 insert into net.test_requests(url) values(url) returning id into result; return result;
end $$;
create table public.billing_hosted_inbox (id text primary key, context_id uuid not null, scope text not null default 'connect', event jsonb not null default '{}', received_at timestamptz default clock_timestamp(), processed_at timestamptz, attempts integer not null default 0, next_attempt_at timestamptz not null default clock_timestamp(),last_error text);
create table public.billing_stripe_attempts (id uuid primary key, context_id uuid not null, resolved boolean not null default false, state text not null default 'preparing', updated_at timestamptz not null default clock_timestamp());
create table public.billing_hosted_reconciliation (attempt_id uuid primary key references public.billing_stripe_attempts(id),next_attempt_at timestamptz not null default clock_timestamp(),last_error text);
create table public.billing_refunds (id uuid primary key,attempt_id uuid not null references public.billing_stripe_attempts(id),state text not null);
create table public.billing_hosted_lanes (lane text primary key, token uuid, lease_until timestamptz);
insert into public.billing_hosted_lanes(lane) values('stripe');
select vault.create_secret(repeat('x',40),'hsp_billing_worker_secret');
`;
const activate = `
insert into cron.job(jobname,schedule,command) values('hsp-billing-stripe-preprod','* * * * *',
  'select net.http_post(url:=''https://preprod.horseshowplatform.com/api/billing/run-stripe'');');
insert into public.billing_hosted_inbox(id,context_id,processed_at) values('evt_history','11111111-1111-4111-8111-111111111111',clock_timestamp());
`;
const checks = `
do $$ begin
 assert (select command='select public.billing_preprod_stripe_wake();' and active from cron.job where jobname='hsp-billing-stripe-preprod');
 assert not has_function_privilege('anon','public.billing_preprod_stripe_wake()','EXECUTE');
 assert not has_function_privilege('authenticated','public.billing_preprod_stripe_wake()','EXECUTE');
 assert not has_function_privilege('service_role','public.billing_preprod_stripe_wake()','EXECUTE');
 assert public.billing_preprod_stripe_wake() is null, 'empty queue made a request';
 assert (select count(*) from net.test_requests)=0;
end $$;

-- A not-yet-due item and a different context must not wake the worker.
insert into public.billing_hosted_inbox(id,context_id,next_attempt_at) values
 ('evt_future','11111111-1111-4111-8111-111111111111',clock_timestamp()+interval '1 hour'),
 ('evt_other','22222222-2222-4222-8222-222222222222',clock_timestamp());
do $$ begin
 assert public.billing_preprod_stripe_wake() is null;
 assert (select count(*) from net.test_requests)=0, 'future or other-context event made a request';
end $$;

-- The enqueue and wakeup share a transaction: rollback removes both.
begin;
insert into public.billing_hosted_inbox(id,context_id) values('evt_rollback','11111111-1111-4111-8111-111111111111');
do $$ begin assert (select count(*) from net.test_requests)=1; end $$;
rollback;
do $$ begin
 assert not exists(select 1 from public.billing_hosted_inbox where id='evt_rollback');
 assert (select count(*) from net.test_requests)=0;
end $$;

-- New durable event wakes once; a duplicate does not enqueue a second wake.
insert into public.billing_hosted_inbox(id,context_id) values('evt_new','11111111-1111-4111-8111-111111111111');
insert into public.billing_hosted_inbox(id,context_id) values('evt_new','11111111-1111-4111-8111-111111111111') on conflict do nothing;
do $$ begin
 assert (select count(*) from net.test_requests)=1, 'new event or duplicate wakeup is wrong';
 assert (select url from net.test_requests limit 1)='https://preprod.horseshowplatform.com/api/billing/run-stripe';
end $$;
update public.billing_hosted_inbox set processed_at=clock_timestamp() where id='evt_new';
do $$ begin assert public.billing_preprod_stripe_wake() is null; end $$;

-- A retry is silent before its deadline, then recovered by the scheduled scan.
update public.billing_hosted_inbox set next_attempt_at=clock_timestamp()-interval '1 second' where id='evt_future';
do $$ begin
 assert public.billing_preprod_stripe_wake() is not null;
 assert (select count(*) from net.test_requests)=2;
end $$;
update public.billing_hosted_inbox set processed_at=clock_timestamp() where id='evt_future';

-- Unresolved attempts use the same 60-second default as billing_hosted_next.
insert into public.billing_stripe_attempts(id,context_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111');
do $$ begin assert public.billing_preprod_stripe_wake() is null; end $$;
update public.billing_stripe_attempts set updated_at=clock_timestamp()-interval '61 seconds' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$ begin assert public.billing_preprod_stripe_wake() is not null; end $$;
update public.billing_stripe_attempts set resolved=true where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$ begin assert public.billing_preprod_stripe_wake() is null; end $$;

-- A due reconciliation and an unresolved refund on a resolved attempt count.
insert into public.billing_refunds(id,attempt_id,state) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','pending');
insert into public.billing_hosted_reconciliation(attempt_id,next_attempt_at) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',clock_timestamp()+interval '1 hour');
do $$ begin assert public.billing_preprod_stripe_wake() is null; end $$;
update public.billing_hosted_reconciliation set next_attempt_at=clock_timestamp()-interval '1 second' where attempt_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$ begin assert (select count(*) from net.test_requests)=4, 'due reconciliation did not wake immediately'; end $$;
update public.billing_refunds set state='succeeded' where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
do $$ begin assert public.billing_preprod_stripe_wake() is null; end $$;

-- A busy lane suppresses the call; a released or expired lane is recoverable.
update public.billing_hosted_lanes set lease_until=clock_timestamp()+interval '5 minutes' where lane='stripe';
insert into public.billing_hosted_inbox(id,context_id) values('evt_busy','11111111-1111-4111-8111-111111111111');
do $$ begin assert (select count(*) from net.test_requests)=4; assert public.billing_preprod_stripe_wake() is null; end $$;
update public.billing_hosted_lanes set lease_until=clock_timestamp()-interval '1 second' where lane='stripe';
do $$ begin assert public.billing_preprod_stripe_wake() is not null; end $$;
update public.billing_hosted_inbox set processed_at=clock_timestamp() where id='evt_busy';

-- Failure to enqueue HTTP must never roll back an authenticated webhook.
select set_config('test.fail_http','yes',false);
insert into public.billing_hosted_inbox(id,context_id) values('evt_net_failure','11111111-1111-4111-8111-111111111111');
do $$ begin
 assert exists(select 1 from public.billing_hosted_inbox where id='evt_net_failure');
 assert (select count(*) from net.test_requests)=5;
end $$;
select set_config('test.fail_http','no',false);
do $$ begin assert public.billing_preprod_stripe_wake() is not null; end $$;
`;

let started = false;
try {
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name, '--network', 'none', '-e', 'POSTGRES_PASSWORD=local-fixture-only', image], {stdio: 'ignore'});
  started = true;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const logs = spawnSync('docker', ['logs', name], {encoding: 'utf8'});
    if (!(logs.stdout + logs.stderr).includes('PostgreSQL init process complete; ready for start up.')) {
      await delay(1000);
      continue;
    }
    const probe = spawnSync('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atqc', "select to_regclass('vault.decrypted_secrets') is not null"], {encoding: 'utf8'});
    if (probe.status === 0 && probe.stdout.trim() === 't') { ready = true; break; }
    await delay(1000);
  }
  if (!ready) throw new Error('Isolated PostgreSQL did not start.');
  sql(setup);
  sql(migration);
  sql("do $$ begin assert to_regprocedure('public.billing_preprod_stripe_wake()') is null, 'non-PREPROD guard failed'; end $$;");
  sql(activate);
  sql(migration);
  sql(checks);
  sql(rollback);
  sql(`do $$ begin
    assert position('https://preprod.horseshowplatform.com/api/billing/run-stripe' in (select command from cron.job where jobname='hsp-billing-stripe-preprod'))>0;
    assert to_regprocedure('public.billing_preprod_stripe_wake()') is null;
    assert exists(select 1 from public.billing_hosted_inbox where id='evt_net_failure'), 'rollback removed inbox data';
  end $$;`);
  console.log('PASS isolated PostgreSQL: preprod guard, idle/future work, commit/rollback, duplicate, retry, refunds, lane lease, missed wake recovery and operational rollback.');
} finally {
  if (started) spawnSync('docker', ['rm', '--force', name], {stdio: 'ignore'});
}
