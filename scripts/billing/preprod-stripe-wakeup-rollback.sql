-- PREPROD ONLY. Restores the previous unconditional minute-by-minute request.
-- It does not delete financial rows, inbox events, retries, or the PDF job.
begin;
do $rollback$
begin
  if to_regclass('cron.job') is null or not exists (
    select 1 from cron.job where jobname = 'hsp-billing-stripe-preprod'
      and command = 'select public.billing_preprod_stripe_wake();'
  ) then
    raise exception 'Expected PREPROD Stripe wakeup job not found; no rollback applied';
  end if;
  if (select count(*) from vault.decrypted_secrets where name = 'hsp_billing_worker_secret') <> 1 then
    raise exception 'PREPROD Stripe worker secret is missing or ambiguous';
  end if;

  drop trigger if exists billing_preprod_stripe_inbox_wakeup on public.billing_hosted_inbox;
  drop trigger if exists billing_preprod_stripe_reconciliation_wakeup on public.billing_hosted_reconciliation;
  perform cron.schedule('hsp-billing-stripe-preprod','* * * * *',$job$
    select net.http_post(
      url:='https://preprod.horseshowplatform.com/api/billing/run-stripe',
      headers:=jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='hsp_billing_worker_secret')),
      body:='{}'::jsonb,timeout_milliseconds:=230000);
  $job$);
  drop function if exists public.billing_preprod_stripe_row_wakeup();
  drop function if exists public.billing_preprod_stripe_wake();
end
$rollback$;
commit;
