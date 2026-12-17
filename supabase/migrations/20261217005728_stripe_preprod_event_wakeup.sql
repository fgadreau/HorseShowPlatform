-- PREPROD operational change only. Other databases must not gain a wakeup,
-- a trigger, or a scheduler. The existing test-only worker remains unchanged.
begin;

do $install$
declare
  pilot_context uuid;
  context_count integer;
  job_command text;
begin
  if to_regclass('cron.job') is null then
    raise notice 'Stripe PREPROD wakeup skipped: pg_cron is absent';
    return;
  end if;

  select command into job_command from cron.job
  where jobname = 'hsp-billing-stripe-preprod';
  if job_command is null then
    raise notice 'Stripe PREPROD wakeup skipped: PREPROD job is absent';
    return;
  end if;
  if (select count(*) from cron.job where jobname = 'hsp-billing-stripe-preprod') <> 1 then
    raise exception 'Stripe PREPROD job name is ambiguous';
  end if;
  if position('https://preprod.horseshowplatform.com/api/billing/run-stripe' in job_command) = 0 then
    raise exception 'Stripe PREPROD job target differs from the expected endpoint';
  end if;
  if to_regclass('vault.decrypted_secrets') is null
     or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'Stripe PREPROD requires Vault and pg_net';
  end if;
  if (select count(*) from vault.decrypted_secrets where name = 'hsp_billing_worker_secret') <> 1 then
    raise exception 'Stripe PREPROD worker secret is missing or ambiguous';
  end if;
  if not exists (select 1 from public.billing_hosted_lanes where lane = 'stripe') then
    raise exception 'Stripe PREPROD worker lane is missing';
  end if;

  -- The hosted worker handles one configured context. Fail closed if existing
  -- Stripe data does not identify exactly one context; never guess across shows.
  select count(*), min(context_id::text)::uuid into context_count, pilot_context
  from (
    select context_id from public.billing_hosted_inbox
    union
    select context_id from public.billing_stripe_attempts
  ) contexts;
  if context_count <> 1 then
    raise exception 'Stripe PREPROD pilot context must be uniquely identified';
  end if;

  execute format($definition$
    create or replace function public.billing_preprod_stripe_wake()
    returns bigint language plpgsql security definer set search_path = '' as $function$
    declare
      pilot_context constant uuid := %L::uuid;
      worker_secret text;
    begin
      -- This predicate mirrors billing_hosted_next('stripe'), including pending
      -- refunds on resolved attempts and the existing reconciliation deadline.
      if not exists (
        select 1 from public.billing_hosted_inbox i
        where i.context_id = pilot_context and i.processed_at is null
          and i.next_attempt_at <= clock_timestamp()
      ) and not exists (
        select 1 from public.billing_stripe_attempts a
        left join public.billing_hosted_reconciliation r on r.attempt_id = a.id
        where a.context_id = pilot_context
          and (not a.resolved or exists (
            select 1 from public.billing_refunds rr
            where rr.attempt_id = a.id and rr.state in ('preparing','pending','requires_action')
          ))
          and a.state <> 'anomaly'
          and coalesce(r.next_attempt_at, a.updated_at + interval '60 seconds') <= clock_timestamp()
      ) then
        return null;
      end if;

      -- Another worker is already handling the lane. A missed wakeup or an
      -- expired lease is recovered by the next conditional cron execution.
      if exists (select 1 from public.billing_hosted_lanes
                 where lane = 'stripe' and lease_until > clock_timestamp()) then
        return null;
      end if;

      select decrypted_secret into strict worker_secret from vault.decrypted_secrets
      where name = 'hsp_billing_worker_secret';
      if worker_secret is null or length(worker_secret) < 32 then
        raise exception 'Invalid Stripe PREPROD worker secret';
      end if;
      return net.http_post(
        url := 'https://preprod.horseshowplatform.com/api/billing/run-stripe',
        headers := jsonb_build_object('Content-Type','application/json',
                                      'Authorization','Bearer ' || worker_secret),
        body := '{}'::jsonb,
        timeout_milliseconds := 230000
      );
    end
    $function$
  $definition$, pilot_context::text);

  execute $definition$
    create or replace function public.billing_preprod_stripe_row_wakeup()
    returns trigger language plpgsql security definer set search_path = '' as $function$
    begin
      if tg_table_name = 'billing_hosted_inbox' then
        if new.processed_at is not null then return new; end if;
      end if;
      if new.next_attempt_at <= clock_timestamp() then
        begin
          perform public.billing_preprod_stripe_wake();
        exception when others then
          -- Preserve the durable webhook insert. Cron will retry the wakeup.
          raise warning 'Stripe PREPROD wakeup failed (SQLSTATE %); cron will retry', sqlstate;
        end;
      end if;
      return new;
    end
    $function$
  $definition$;

  revoke all on function public.billing_preprod_stripe_wake() from public, anon, authenticated, service_role;
  revoke all on function public.billing_preprod_stripe_row_wakeup() from public, anon, authenticated, service_role;

  create or replace trigger billing_preprod_stripe_inbox_wakeup
  after insert on public.billing_hosted_inbox
  for each row execute function public.billing_preprod_stripe_row_wakeup();

  create or replace trigger billing_preprod_stripe_reconciliation_wakeup
  after insert or update of next_attempt_at on public.billing_hosted_reconciliation
  for each row execute function public.billing_preprod_stripe_row_wakeup();

  -- Keep the minute-level recovery latency without invoking Vercel for an idle
  -- or not-yet-due queue. The existing job name and worker authentication stay.
  perform cron.schedule('hsp-billing-stripe-preprod', '* * * * *',
                        'select public.billing_preprod_stripe_wake();');
end
$install$;

commit;
