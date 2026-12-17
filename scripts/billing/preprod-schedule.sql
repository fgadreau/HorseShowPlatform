-- REVIEW TEMPLATE. Do not run before the explicit remote-trial authorization.
-- Run only in the PREPROD project SQL editor after enabling pg_cron/pg_net/Vault.
-- Vault names below are populated securely in the console, not in this file.
begin;
do $$ begin
 if not exists(select 1 from pg_extension where extname='pg_cron') or not exists(select 1 from pg_extension where extname='pg_net') then raise exception 'Cron/pg_net required';end if;
 if to_regprocedure('public.billing_hosted_claim(text)') is null then raise exception 'Billing hosted migration required';end if;
 if to_regprocedure('public.billing_preprod_stripe_wake()') is null then raise exception 'PREPROD Stripe wakeup migration required';end if;
 if (select count(*) from vault.decrypted_secrets where name='hsp_billing_worker_secret')<>1 then raise exception 'Unique worker secret required';end if;
 if exists(select 1 from vault.decrypted_secrets where name='hsp_billing_worker_secret' and length(decrypted_secret)<32) then raise exception 'Invalid Vault secret';end if;
end $$;
select cron.schedule('hsp-billing-stripe-preprod','* * * * *',$job$
 select public.billing_preprod_stripe_wake();
$job$);
-- Financial PDFs are generated on demand; do not schedule the archived PDF worker.
commit;
-- Never delete the inbox/outbox or historical PDF artifacts to pause the pilot.
