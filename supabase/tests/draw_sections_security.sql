begin;
-- Some local development databases predate the presentation-draw migration.
-- Install a temporary stub solely to validate this additive migration there.
do $outer$ begin
  if to_regprocedure('public.get_presentation_draw(uuid,text)') is null then
    execute $stub$create function public.get_presentation_draw(uuid, text) returns jsonb language plpgsql as $body$declare b record; raw_runs jsonb; begin select runs into raw_runs from public.show_score_block_setups where block_id=b.id; return '{"rows":[],"source":"generated","version":1}'::jsonb; end$body$$stub$;
  end if;
  if to_regprocedure('public.publish_block_draw(uuid)') is null then
    execute $stub$create function public.publish_block_draw(uuid) returns public.block_draw_publications language sql as 'select null::public.block_draw_publications'$stub$;
  end if;
end $outer$;
\ir ../migrations/20261215031014_draw_sections.sql

do $$
begin
  if has_table_privilege('anon', 'public.block_draw_section_configs', 'SELECT') then
    raise exception 'Anonymous users must not read manual section assignments';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.block_draw_section_configs'::regclass) then
    raise exception 'Section configurations must have row security';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'block_draw_section_configs' and policyname = 'Show staff manage draw sections') then
    raise exception 'Section configuration staff policy is missing';
  end if;
end $$;

-- Use temporary trigger targets and roll back all fixture changes.
create temporary table test_section_score(block_id uuid, active_manoeuvre jsonb);
create trigger test_section_start before insert or update on test_section_score
  for each row execute function public.draw_section_record_scoring_start();
create temporary table test_section_entry(id uuid, class_id uuid, horse_id uuid, rider_contact_id uuid, owner_contact_id uuid, is_late boolean);
create trigger test_section_guard before insert on test_section_entry
  for each row execute function public.draw_section_guard_late_entry();
create temporary table test_section_late(id uuid, class_id uuid, horse_id uuid, rider_contact_id uuid, owner_contact_id uuid, payer_contact_id uuid, show_id uuid, entry_number integer, status text, is_late boolean, late_draw_placement text);
create trigger test_section_append after insert on test_section_late
  for each row execute function public.draw_section_append_late_entry();
create temporary table test_section_scored(run_id uuid);
create trigger test_section_score_final before insert on test_section_scored
  for each row execute function public.draw_section_record_scored_run();

do $$
declare e public.entries; e2 public.entries; e3 public.entries; class2 public.classes; b public.blocks; actor uuid; presentation jsonb; candidate jsonb; class_list jsonb; rejected boolean := false;
begin
  select e0.* into e from public.entries e0 join public.classes c on c.id = e0.class_id join public.show_score_block_setups s on s.block_id = c.block_id limit 1;
  select b0.* into b from public.blocks b0 join public.classes c on c.block_id = b0.id where c.id = e.class_id;
  if e.id is null or b.id is null then raise exception 'A local entry fixture is required'; end if;
  select p.user_id into actor from public.organization_members m join public.user_profiles p on p.id = m.user_id
    where m.organization_id = b.organization_id and m.role in ('admin', 'secretary') and p.user_id is not null limit 1;
  if actor is null then raise exception 'A local staff fixture is required'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('session_replication_role', 'replica', true);
  delete from public.block_run_class_entries where block_run_id in (select block_run_id from public.block_run_entries where block_id = b.id);
  delete from public.block_run_entries where block_id = b.id;
  update public.organizations set back_number_policy = 'rider' where id = b.organization_id;
  update public.entries set entry_number = coalesce(entry_number, 123), status = 'active' where id = e.id;
  update public.blocks set draw_prepared_at = null, draw_version = 0, draw_published_version = null, entries_close_at = now() - interval '1 day' where id = b.id;
  perform set_config('session_replication_role', 'origin', true);
  insert into public.block_draw_section_configs values (b.id, jsonb_build_object('sections', jsonb_build_array(
    jsonb_build_object('id', 'a', 'subtitle', 'A', 'classIds', jsonb_build_array(e.class_id::text)),
    jsonb_build_object('id', 'b', 'subtitle', 'B', 'classIds', '[]'::jsonb)), 'overrides', '{}'::jsonb));
  candidate := jsonb_build_array(jsonb_build_object('id', e.id, 'blockRunId', e.id, 'runId', e.id,
    'entryIds', jsonb_build_array(e.id), 'horseId', e.horse_id, 'riderContactId', e.rider_contact_id,
    'ownerContactId', e.owner_contact_id, 'draw', 1, 'sectionId', 'a', 'sectionLabel', 'Section 1 — A'));
  select jsonb_agg(jsonb_build_object('id', id)) into class_list from public.classes where block_id = b.id;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  rejected := false;
  begin perform public.prepare_section_draw(b.id, candidate, '[]'::jsonb, class_list);
  exception when insufficient_privilege then rejected := true; end;
  if not rejected then raise exception 'An unrelated user must not generate this draw'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  rejected := false;
  begin
    perform public.prepare_section_draw(b.id, jsonb_set(candidate, '{0,entryIds}', jsonb_build_array(e.id, e.id)), '[]'::jsonb, class_list);
  exception when others then if sqlerrm = 'DRAW_SECTION_ENTRIES_CHANGED' then rejected := true; else raise; end if; end;
  if not rejected or exists(select 1 from public.block_run_entries where block_id = b.id) then
    raise exception 'An invalid draw must fail without leaving partial run links';
  end if;
  perform public.prepare_section_draw(b.id, candidate, '[]'::jsonb, class_list);
  if not exists(select 1 from public.block_run_class_entries where block_run_id = e.id and entry_id = e.id)
    or (select draw_version from public.blocks where id = b.id) <> 1 then raise exception 'Atomic section draw was not saved'; end if;
  rejected := false;
  begin update public.show_score_block_setups set runs = '[]'::jsonb where block_id = b.id;
  exception when others then if sqlerrm = 'DRAW_SECTION_USE_PUBLISH' then rejected := true; else raise; end if; end;
  if not rejected then raise exception 'A stale scoring client must not erase a published section draw'; end if;
  -- Test only: bypass unrelated historical draw-readiness triggers while the
  -- existing setup is temporarily replaced inside this rolled-back transaction.
  perform set_config('session_replication_role', 'replica', true);
  update public.show_score_block_setups set runs = '[{"draw":1,"sectionId":"a"}]'::jsonb where block_id = b.id;
  perform set_config('session_replication_role', 'origin', true);
  insert into test_section_score values (b.id, '{"draw":1}'::jsonb);
  if not exists (select 1 from public.block_draw_started_sections where block_id = b.id and section_id = 'a') then
    raise exception 'Activating the first run should close its section';
  end if;
  if exists (select 1 from public.block_draw_started_sections where block_id = b.id and section_id = 'b') then
    raise exception 'Future sections must stay open';
  end if;
  begin
    insert into test_section_entry values (gen_random_uuid(), e.class_id, e.horse_id, e.rider_contact_id, e.owner_contact_id, true);
  exception when others then
    if sqlerrm = 'DRAW_SECTION_ALREADY_STARTED' then rejected := true; else raise; end if;
  end;
  if not rejected then raise exception 'Late entries in started sections must be rejected'; end if;
  -- Stage an unstarted second section, then add an existing fixture team there.
  perform set_config('session_replication_role', 'replica', true);
  update public.block_draw_section_configs set config = jsonb_build_object('sections', jsonb_build_array(
    jsonb_build_object('id', 'a', 'subtitle', 'A', 'classIds', '[]'::jsonb),
    jsonb_build_object('id', 'b', 'subtitle', 'B', 'classIds', jsonb_build_array(e.class_id::text))), 'overrides', '{}'::jsonb) where block_id = b.id;
  update public.organizations set back_number_policy = 'rider' where id = b.organization_id;
  update public.entries set entry_number = coalesce(entry_number, 123), status = 'active'
    where class_id in (select id from public.classes where block_id = b.id);
  update public.blocks set draw_version = 1 where id = b.id;
  update public.show_score_block_setups set runs = '[{"draw":1,"sectionId":"a","id":"other-a"},{"draw":2,"sectionId":"b","id":"other-b"}]'::jsonb where block_id = b.id;
  perform set_config('session_replication_role', 'origin', true);
  insert into test_section_late values (e.id, e.class_id, e.horse_id, e.rider_contact_id, e.owner_contact_id, e.payer_contact_id, e.show_id, e.entry_number, 'active', true, 'negative');
  if not exists (select 1 from public.block_draw_section_drafts s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'id' = e.id::text and (r.run->>'draw')::numeric = 1.99 and r.run->>'sectionId' = 'b') then
    raise exception 'Late team should be inserted at the beginning of its section with a stable intermediate draw';
  end if;
  if not exists (select 1 from public.block_draw_section_drafts s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'id' = 'other-b' and (r.run->>'draw')::numeric = 2) then
    raise exception 'Previously published numbers must stay unchanged';
  end if;
  if exists (select 1 from public.show_score_block_setups s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'id' = e.id::text) then
    raise exception 'A late entry must stay out of the official ShowScore setup before publication';
  end if;
  e3 := e; e3.id := gen_random_uuid(); e3.status := 'active'; e3.is_late := true; e3.entry_number := 124;
  select id into e3.horse_id from public.horses where id <> e.horse_id limit 1;
  select id into e3.rider_contact_id from public.contacts where id <> coalesce(e.rider_contact_id, e.owner_contact_id) limit 1;
  if e3.horse_id is null or e3.rider_contact_id is null then raise exception 'A second synthetic team is required'; end if;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.entries select (e3).*;
  perform set_config('session_replication_role', 'origin', true);
  insert into test_section_late values (e3.id, e3.class_id, e3.horse_id, e3.rider_contact_id, e3.owner_contact_id, e3.payer_contact_id, e3.show_id, e3.entry_number, 'active', true, 'end');
  if not exists (select 1 from public.block_draw_section_drafts s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'id' = e3.id::text and (r.run->>'draw')::numeric = 3 and r.run->>'sectionId' = 'b') then
    raise exception 'Late team should be added at the end of its section';
  end if;
  -- A second class for the same horse and rider stays one physical run and
  -- follows the earlier matching section, provided neither section has begun.
  delete from public.block_draw_started_sections where block_id = b.id;
  select * into class2 from public.classes where id = e.class_id;
  class2.id := gen_random_uuid(); class2.code := 'TEST-' || left(class2.id::text, 8); class2.name := 'Section test';
  select coalesce(max(sort_order), 0) + 1 into class2.sort_order from public.classes where block_id = b.id;
  e2 := e; e2.id := gen_random_uuid(); e2.class_id := class2.id; e2.status := 'active'; e2.entry_number := 123;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.classes select (class2).*;
  insert into public.entries select (e2).*;
  perform set_config('session_replication_role', 'origin', true);
  perform set_config('session_replication_role', 'replica', true);
  update public.block_draw_section_configs set config = jsonb_build_object('sections', jsonb_build_array(
    jsonb_build_object('id', 'a', 'subtitle', 'A', 'classIds', jsonb_build_array(class2.id::text)),
    jsonb_build_object('id', 'b', 'subtitle', 'B', 'classIds', jsonb_build_array(e.class_id::text))), 'overrides', '{}'::jsonb) where block_id = b.id;
  perform set_config('session_replication_role', 'origin', true);
  insert into test_section_late values (e2.id, e2.class_id, e2.horse_id, e2.rider_contact_id, e2.owner_contact_id, e2.payer_contact_id, e2.show_id, e2.entry_number, 'active', true, 'negative');
  if (select count(*) from public.block_draw_section_drafts s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'horseId' = e.horse_id::text and r.run->>'sectionId' = 'a' and r.run->'entryIds' ? e.id::text and r.run->'entryIds' ? e2.id::text) <> 1 then
    raise exception 'Multi-class team should have one run in the first matching section';
  end if;
  select p.user_id into actor from public.organization_members m join public.user_profiles p on p.id = m.user_id
    where m.organization_id = b.organization_id and m.role in ('admin', 'secretary') and p.user_id is not null limit 1;
  if actor is null then raise exception 'A local staff fixture is required'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  if position('target_horse' in pg_get_functiondef('public.get_presentation_draw_without_sections(uuid,text)'::regprocedure)) > 0 then
    presentation := public.get_presentation_draw(b.id, 'generated');
    if not exists (select 1 from jsonb_array_elements(presentation->'rows') row where row->>'id' = e.id::text and row->>'section_label' = 'Section 1 — A') then
      raise exception 'Presentation draft must include the new run and its section';
    end if;
  end if;
  perform public.publish_block_draw(b.id);
  if exists (select 1 from public.block_draw_section_drafts where block_id = b.id) then
    raise exception 'Publishing must clear the draft';
  end if;
  if not exists (select 1 from public.show_score_block_setups s, jsonb_array_elements(s.runs) r(run) where s.block_id = b.id and r.run->>'id' = e.id::text and r.run->>'sectionId' = 'a') then
    raise exception 'Publishing must make the draft available to ShowScore';
  end if;
  if position('target_horse' in pg_get_functiondef('public.get_presentation_draw_without_sections(uuid,text)'::regprocedure)) > 0 then
    presentation := public.get_presentation_draw(b.id, 'published');
    if not exists (select 1 from jsonb_array_elements(presentation->'rows') row where row->>'id' = e.id::text and row->>'section_label' = 'Section 1 — A') then
      raise exception 'Published presentation must include the new run and its section';
    end if;
  end if;
  insert into test_section_scored values (e.id);
  if not exists (select 1 from public.block_draw_started_sections where block_id = b.id and section_id = 'a') then
    raise exception 'An official score should close the section';
  end if;
end $$;

rollback;
