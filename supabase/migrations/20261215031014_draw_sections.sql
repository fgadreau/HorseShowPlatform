-- Manual team assignments are private to show staff; published runs carry
-- the public section labels in their versioned publication snapshot.
create table public.block_draw_section_configs (
  block_id uuid primary key references public.blocks(id) on delete cascade,
  config jsonb not null,
  constraint block_draw_section_config_shape check (
    coalesce(jsonb_typeof(config) = 'object'
      and jsonb_typeof(config->'sections') = 'array'
      and jsonb_typeof(config->'overrides') = 'object', false)
  )
);
alter table public.block_draw_section_configs enable row level security;
revoke all on public.block_draw_section_configs from public, anon, authenticated;
grant select, insert, update, delete on public.block_draw_section_configs to authenticated;
create policy "Show staff manage draw sections" on public.block_draw_section_configs
  for all to authenticated
  using (exists (select 1 from public.blocks b where b.id = block_id and (public.can_manage_show(b.show_id, array['organizer', 'secretary']) or public.is_org_member(b.organization_id, array['admin', 'secretary']))))
  with check (exists (select 1 from public.blocks b where b.id = block_id and (public.can_manage_show(b.show_id, array['organizer', 'secretary']) or public.is_org_member(b.organization_id, array['admin', 'secretary']))));

create table public.block_draw_section_drafts (
  block_id uuid primary key references public.blocks(id) on delete cascade,
  runs jsonb not null check (jsonb_typeof(runs) = 'array')
);
alter table public.block_draw_section_drafts enable row level security;
revoke all on public.block_draw_section_drafts from public, anon, authenticated;
grant select on public.block_draw_section_drafts to authenticated;
create policy "Show staff view section drafts" on public.block_draw_section_drafts for select to authenticated
  using (exists (select 1 from public.blocks b where b.id = block_id and (public.can_manage_show(b.show_id, array['organizer', 'secretary']) or public.is_org_member(b.organization_id, array['admin', 'secretary']))));

-- Internal transaction markers cannot be set through the client API.
create table public.block_draw_publication_leases (
  block_id uuid not null references public.blocks(id) on delete cascade,
  transaction_id bigint not null,
  primary key (block_id, transaction_id)
);
alter table public.block_draw_publication_leases enable row level security;
revoke all on public.block_draw_publication_leases from public, anon, authenticated;

-- Existing published or scored orders cannot be silently reconfigured.
create function public.draw_section_config_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target_block uuid := case when tg_op = 'DELETE' then old.block_id else new.block_id end;
begin
  perform public.entry_draw_lock(target_block);
  if exists (select 1 from public.blocks where id = target_block and draw_prepared_at is not null) then
    raise exception 'DRAW_SECTION_CONFIG_LOCKED';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.draw_section_config_guard() from public, anon, authenticated;
create trigger draw_section_config_guard before insert or update or delete on public.block_draw_section_configs
  for each row execute function public.draw_section_config_guard();

-- Initial section draws are saved atomically with their run links. This lets
-- late-entry creation serialize with generation instead of missing a team.
create function public.prepare_section_draw(p_block uuid, p_runs jsonb, p_judges jsonb, p_classes jsonb)
returns public.show_score_block_setups language plpgsql security definer set search_path = '' as $$
declare target public.blocks; cfg jsonb; setup public.show_score_block_setups;
begin
  if auth.uid() is null then raise exception 'CONTROL_ROOM_FORBIDDEN' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || p_block::text, 0));
  perform public.entry_draw_lock(p_block);
  select * into target from public.blocks where id = p_block for update;
  if target.id is null or not (public.is_platform_admin() or public.is_org_member(target.organization_id, array['admin', 'secretary']) or public.has_show_role(target.show_id, array['secretary'])) then
    raise exception 'CONTROL_ROOM_FORBIDDEN' using errcode = '42501';
  end if;
  if target.draw_prepared_at is not null or target.draw_version > 0 then raise exception 'DRAW_SECTION_CANNOT_REGENERATE'; end if;
  if target.entries_close_at is not null and target.entries_close_at > clock_timestamp() then raise exception 'DRAW_SECTION_ENTRIES_OPEN'; end if;
  select config into cfg from public.block_draw_section_configs where block_id = p_block;
  if cfg is null or jsonb_array_length(cfg->'sections') = 0 then raise exception 'DRAW_SECTION_CONFIG_MISSING'; end if;
  if jsonb_typeof(p_runs) is distinct from 'array' or jsonb_array_length(p_runs) = 0
    or jsonb_typeof(p_judges) is distinct from 'array' or jsonb_typeof(p_classes) is distinct from 'array' then raise exception 'DRAW_SECTION_INVALID_RUNS'; end if;
  if exists (select 1 from public.classes c where c.block_id = p_block and
      (select count(*) from jsonb_array_elements(p_classes) item(class_data) where item.class_data->>'id' = c.id::text) <> 1)
    or exists (select 1 from jsonb_array_elements(p_classes) item(class_data) where not exists
      (select 1 from public.classes c where c.block_id = p_block and c.id::text = item.class_data->>'id')) then
    raise exception 'DRAW_SECTION_CLASSES_CHANGED';
  end if;
  perform public.entry_draw_assert_ready(p_block);
  if exists (select 1 from public.entries e join public.classes c on c.id = e.class_id where c.block_id = p_block
    and e.status in ('active', 'completed') and (e.entry_number is null or e.entry_number < 1)) then raise exception 'DRAW_SECTION_BACK_NUMBER_REQUIRED'; end if;
  if exists (select 1 from jsonb_array_elements(p_runs) r(run)
    where jsonb_typeof(r.run->'entryIds') is distinct from 'array' or jsonb_array_length(r.run->'entryIds') = 0
      or not exists (select 1 from jsonb_array_elements(cfg->'sections') with ordinality s(section, ordinality)
        where s.section->>'id' = r.run->>'sectionId'
          and r.run->>'sectionLabel' = concat('Section ', s.ordinality, case when nullif(btrim(s.section->>'subtitle'), '') is not null then ' — ' || btrim(s.section->>'subtitle') else '' end))
      or r.run->>'blockRunId' is distinct from r.run->>'runId'
      or not (r.run->'entryIds' ? (r.run->>'blockRunId'))
      or coalesce((r.run->>'draw')::numeric, 0) <= 0) then
    raise exception 'DRAW_SECTION_INVALID_RUNS';
  end if;
  if (select count(*) from jsonb_array_elements(p_runs)) <> (select count(distinct (run->>'draw')::numeric) from jsonb_array_elements(p_runs) r(run)) then
    raise exception 'DRAW_SECTION_INVALID_RUNS';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_runs) r(run)
    group by r.run->>'horseId', coalesce(nullif(r.run->>'riderContactId', ''), r.run->>'ownerContactId') having count(*) > 1
  ) then raise exception 'DRAW_SECTION_INVALID_RUNS'; end if;
  if exists (
    select 1 from public.entries e join public.classes c on c.id = e.class_id
    where c.block_id = p_block and e.status in ('active', 'completed')
      and (select count(*) from jsonb_array_elements(p_runs) r(run), jsonb_array_elements_text(r.run->'entryIds') ids(id) where ids.id = e.id::text) <> 1
  ) or exists (
    select 1 from jsonb_array_elements(p_runs) r(run), jsonb_array_elements_text(r.run->'entryIds') ids(id)
    where not exists (select 1 from public.entries e join public.classes c on c.id = e.class_id
      where e.id::text = ids.id and c.block_id = p_block and e.status in ('active', 'completed')
        and e.horse_id::text = r.run->>'horseId'
        and coalesce(e.rider_contact_id, e.owner_contact_id)::text = coalesce(nullif(r.run->>'riderContactId', ''), r.run->>'ownerContactId'))
  ) then raise exception 'DRAW_SECTION_ENTRIES_CHANGED'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_runs) r(run)
    where (cfg->'overrides' ? (r.run->>'blockRunId') and cfg->'overrides'->>(r.run->>'blockRunId') is null)
      or r.run->>'sectionId' is distinct from coalesce(cfg->'overrides'->>(r.run->>'blockRunId'), (
        select item.section->>'id' from jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality)
        where exists (select 1 from jsonb_array_elements_text(r.run->'entryIds') ids(id)
          join public.entries e on e.id::text = ids.id where item.section->'classIds' ? e.class_id::text)
        order by item.ordinality limit 1
      ))
  ) then raise exception 'DRAW_SECTION_ASSIGNMENTS_CHANGED'; end if;
  if exists (
    with ordered as (
      select r.run, r.ordinality, (r.run->>'draw')::numeric draw, item.ordinality section_position,
        lag((r.run->>'draw')::numeric) over (order by r.ordinality) previous_draw,
        lag(item.ordinality) over (order by r.ordinality) previous_section
      from jsonb_array_elements(p_runs) with ordinality r(run, ordinality)
      join lateral jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality) on item.section->>'id' = r.run->>'sectionId'
    ) select 1 from ordered where draw <= previous_draw or section_position < previous_section
  ) or exists (
    with ordered as (select r.run, r.ordinality from jsonb_array_elements(p_runs) with ordinality r(run, ordinality))
    select 1 from ordered a join ordered b on b.ordinality > a.ordinality and b.ordinality - a.ordinality < 9
      and coalesce(nullif(a.run->>'riderContactId', ''), a.run->>'ownerContactId') = coalesce(nullif(b.run->>'riderContactId', ''), b.run->>'ownerContactId')
  ) then raise exception 'DRAW_SECTION_RIDER_SPACING'; end if;
  insert into public.block_run_entries(block_run_id, run_id, show_id, block_id, order_of_go)
    select (r.run->>'blockRunId')::uuid, (r.run->>'runId')::uuid, target.show_id, p_block, (r.run->>'draw')::numeric
    from jsonb_array_elements(p_runs) r(run);
  insert into public.block_run_class_entries(block_run_id, entry_id)
    select (r.run->>'blockRunId')::uuid, ids.id::uuid from jsonb_array_elements(p_runs) r(run), jsonb_array_elements_text(r.run->'entryIds') ids(id);
  insert into public.show_score_block_setups(block_id, organization_id, show_id, show_day_id, pattern, custom_pattern, runs, judges, block_classes, is_draw_imported)
    values (p_block, target.organization_id, target.show_id, target.show_day_id, target.pattern, target.custom_pattern, p_runs, p_judges, p_classes, true)
    on conflict (block_id) do update set pattern = excluded.pattern, custom_pattern = excluded.custom_pattern,
      runs = excluded.runs, judges = excluded.judges, block_classes = excluded.block_classes, is_draw_imported = true
    returning * into setup;
  update public.blocks set draw_prepared_at = coalesce(draw_prepared_at, clock_timestamp()), draw_version = draw_version + 1 where id = p_block;
  return setup;
end $$;
revoke all on function public.prepare_section_draw(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.prepare_section_draw(uuid, jsonb, jsonb, jsonb) to authenticated;

-- A section that has started never reopens if the active scoring cell changes.
create table public.block_draw_started_sections (
  block_id uuid not null references public.blocks(id) on delete cascade,
  section_id text not null,
  started_at timestamptz not null default clock_timestamp(),
  primary key (block_id, section_id)
);
alter table public.block_draw_started_sections enable row level security;
revoke all on public.block_draw_started_sections from public, anon, authenticated;
grant select on public.block_draw_started_sections to authenticated;
create policy "Scoring staff view started sections" on public.block_draw_started_sections
  for select to authenticated using (public.can_score_show_score_class(block_id));

-- Scoring clients acknowledge the start before making a section active.
create function public.start_draw_section(p_block uuid, p_draw numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare active_section text; last_position bigint;
begin
  if auth.uid() is null or not public.can_score_show_score_class(p_block) then
    raise exception 'DRAW_SECTION_FORBIDDEN' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || p_block::text, 0));
  if exists (select 1 from public.block_draw_section_drafts where block_id = p_block)
    and not exists (select 1 from public.show_score_scoring_sessions where block_id = p_block and (active_manoeuvre->>'draw')::numeric = p_draw)
    and not exists (select 1 from public.show_score_judge_sessions where block_id = p_block and (active_manoeuvre->>'draw')::numeric = p_draw) then
    raise exception 'DRAW_SECTION_PUBLICATION_REQUIRED';
  end if;
  select r.run->>'sectionId' into active_section
  from public.show_score_block_setups s, jsonb_array_elements(s.runs) r(run)
  where s.block_id = p_block and (r.run->>'draw')::numeric = p_draw limit 1;
  select item.ordinality into last_position
  from public.block_draw_section_configs c, jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
  where c.block_id = p_block and item.section->>'id' = active_section;
  if last_position is null then raise exception 'DRAW_SECTION_NOT_FOUND'; end if;
  insert into public.block_draw_started_sections(block_id, section_id)
    select p_block, item.section->>'id'
    from public.block_draw_section_configs c, jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
    where c.block_id = p_block and item.ordinality <= last_position and nullif(item.section->>'id', '') is not null
  on conflict do nothing;
end $$;
revoke all on function public.start_draw_section(uuid, numeric) from public, anon, authenticated;
grant execute on function public.start_draw_section(uuid, numeric) to authenticated;

create function public.draw_section_record_scoring_start() returns trigger
language plpgsql security definer set search_path = '' as $$
declare active_draw text; active_section text; last_position bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || new.block_id::text, 0));
  active_draw := new.active_manoeuvre->>'draw';
  if active_draw is null then return new; end if;
  if exists (select 1 from public.block_draw_section_drafts where block_id = new.block_id) then
    if tg_op = 'INSERT' then raise exception 'DRAW_SECTION_PUBLICATION_REQUIRED'; end if;
    if old.active_manoeuvre->>'draw' is distinct from active_draw then raise exception 'DRAW_SECTION_PUBLICATION_REQUIRED'; end if;
  end if;
  select r.run->>'sectionId' into active_section
  from public.show_score_block_setups s, jsonb_array_elements(s.runs) with ordinality r(run, ordinality)
  where s.block_id = new.block_id and (r.run->>'draw')::numeric = active_draw::numeric limit 1;
  select item.ordinality into last_position
  from public.block_draw_section_configs c, jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
  where c.block_id = new.block_id and item.section->>'id' = active_section;
  if last_position is null then return new; end if;
  insert into public.block_draw_started_sections(block_id, section_id)
    select new.block_id, item.section->>'id'
    from public.block_draw_section_configs c, jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
    where c.block_id = new.block_id and item.ordinality <= last_position and nullif(item.section->>'id', '') is not null
  on conflict do nothing;
  return new;
end $$;
revoke all on function public.draw_section_record_scoring_start() from public, anon, authenticated;
create trigger draw_section_scoring_start before insert or update of active_manoeuvre on public.show_score_scoring_sessions
  for each row execute function public.draw_section_record_scoring_start();
create trigger draw_section_judge_start before insert or update of active_manoeuvre on public.show_score_judge_sessions
  for each row execute function public.draw_section_record_scoring_start();

-- Official scores also close their section if they arrive through another
-- scoring integration without an active-manoeuvre event.
create function public.draw_section_record_scored_run() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target_block uuid; active_section text; last_position bigint;
begin
  select block_id into target_block from public.block_run_entries where run_id = new.run_id limit 1;
  if target_block is null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || target_block::text, 0));
  select r.run->>'sectionId' into active_section from public.show_score_block_setups s,
    jsonb_array_elements(s.runs) r(run) where s.block_id = target_block
    and coalesce(r.run->>'runId', r.run->>'id') = new.run_id::text limit 1;
  select item.ordinality into last_position from public.block_draw_section_configs c,
    jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
    where c.block_id = target_block and item.section->>'id' = active_section;
  if last_position is not null then
    insert into public.block_draw_started_sections(block_id, section_id)
      select target_block, item.section->>'id' from public.block_draw_section_configs c,
        jsonb_array_elements(c.config->'sections') with ordinality item(section, ordinality)
      where c.block_id = target_block and item.ordinality <= last_position and nullif(item.section->>'id', '') is not null
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.draw_section_record_scored_run() from public, anon, authenticated;
create trigger draw_section_record_scored_run before insert or update on public.scored_runs
  for each row execute function public.draw_section_record_scored_run();

create function public.draw_section_guard_late_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target_block uuid; cfg jsonb; target_section text; previous_section text; existing_run text;
begin
  if not coalesce(new.is_late, false) then return new; end if;
  select c.block_id into target_block from public.classes c where c.id = new.class_id;
  if target_block is null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || target_block::text, 0));
  select config into cfg from public.block_draw_section_configs where block_id = target_block;
  if cfg is null or jsonb_array_length(cfg->'sections') = 0 then return new; end if;
  select r.run->>'sectionId', coalesce(r.run->>'blockRunId', r.run->>'id') into previous_section, existing_run
    from public.show_score_block_setups s, jsonb_array_elements(coalesce((select d.runs from public.block_draw_section_drafts d where d.block_id = target_block), s.runs)) r(run)
    where s.block_id = target_block and r.run->>'horseId' = new.horse_id::text
      and coalesce(nullif(r.run->>'riderContactId', ''), r.run->>'ownerContactId') = coalesce(new.rider_contact_id, new.owner_contact_id)::text
    limit 1;
  target_section := cfg->'overrides'->>coalesce(existing_run, new.id::text);
  if target_section is null then
    select item.section->>'id' into target_section
      from jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality)
      where item.section->'classIds' ? new.class_id::text or exists (
        select 1 from public.entries e join public.classes c on c.id = e.class_id
        where c.block_id = target_block and e.horse_id = new.horse_id
          and coalesce(e.rider_contact_id, e.owner_contact_id) = coalesce(new.rider_contact_id, new.owner_contact_id)
          and e.status in ('active', 'completed') and item.section->'classIds' ? e.class_id::text
      ) order by item.ordinality limit 1;
  end if;
  if target_section is null then raise exception 'DRAW_SECTION_UNASSIGNED'; end if;
  if exists (select 1 from public.block_draw_started_sections where block_id = target_block and section_id = target_section)
     or (previous_section is distinct from target_section and exists (select 1 from public.block_draw_started_sections where block_id = target_block and section_id = previous_section)) then
    raise exception 'DRAW_SECTION_ALREADY_STARTED';
  end if;
  return new;
end $$;
revoke all on function public.draw_section_guard_late_entry() from public, anon, authenticated;
create trigger draw_section_guard_late_entry before insert on public.entries
  for each row execute function public.draw_section_guard_late_entry();

create function public.draw_section_preserve_run_links() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.entry_draw_lock(old.block_id);
  if exists (
    select 1 from public.blocks b join public.block_draw_section_configs cfg on cfg.block_id = b.id
    where b.id = old.block_id and b.draw_version > 0 and jsonb_array_length(cfg.config->'sections') > 0
  ) then raise exception 'DRAW_SECTION_CANNOT_REGENERATE'; end if;
  return old;
end $$;
revoke all on function public.draw_section_preserve_run_links() from public, anon, authenticated;
create trigger draw_section_preserve_run_links before delete on public.block_run_entries
  for each row execute function public.draw_section_preserve_run_links();

-- A stale ShowScore client may save a cached setup after a new publication.
-- Allow status edits, but never permit it to remove, reorder or reassign runs.
create function public.draw_section_guard_setup_runs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.runs is not distinct from new.runs then return new; end if;
  if exists (select 1 from public.block_draw_publication_leases where block_id = old.block_id and transaction_id = txid_current()) then return new; end if;
  if not exists (select 1 from public.blocks b join public.block_draw_section_configs cfg on cfg.block_id = b.id
      where b.id = old.block_id and b.draw_version > 0 and jsonb_array_length(cfg.config->'sections') > 0) then return new; end if;
  if jsonb_array_length(old.runs) <> jsonb_array_length(new.runs) or exists (
    select 1 from jsonb_array_elements(old.runs) with ordinality a(run, position)
    left join jsonb_array_elements(new.runs) with ordinality b(run, position) on a.position = b.position
    where coalesce(a.run->>'blockRunId', a.run->>'id') is distinct from coalesce(b.run->>'blockRunId', b.run->>'id')
       or (a.run->>'draw')::numeric is distinct from (b.run->>'draw')::numeric
       or a.run->>'sectionId' is distinct from b.run->>'sectionId'
       or a.run->>'sectionLabel' is distinct from b.run->>'sectionLabel'
       or coalesce(a.run->'entryIds', '[]'::jsonb) is distinct from coalesce(b.run->'entryIds', '[]'::jsonb)
       or coalesce(a.run->'divisionIds', '[]'::jsonb) is distinct from coalesce(b.run->'divisionIds', '[]'::jsonb)
  ) then raise exception 'DRAW_SECTION_USE_PUBLISH'; end if;
  return new;
end $$;
revoke all on function public.draw_section_guard_setup_runs() from public, anon, authenticated;
create trigger draw_section_guard_setup_runs before update of runs on public.show_score_block_setups
  for each row execute function public.draw_section_guard_setup_runs();

-- Adding a late class updates the existing team, or inserts a new run in its
-- section without changing any other published draw number. The entry insert,
-- links, draft setup and version update share one transaction.
create function public.draw_section_append_late_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target_block public.blocks; target_id uuid; cfg jsonb; setup public.show_score_block_setups;
  old_run jsonb; next_run jsonb; run_key uuid; target_section text; target_index bigint;
  previous_index bigint; section_label text; left_draw numeric; right_draw numeric; selected_draw numeric;
  working_runs jsonb; remaining jsonb; updated_runs jsonb; class_item public.classes; rider_name text; owner_name text; horse_name text;
begin
  if not coalesce(new.is_late, false) or new.status not in ('active', 'completed') then return new; end if;
  select c.block_id into target_id from public.classes c where c.id = new.class_id;
  if target_id is null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || target_id::text, 0));
  select * into target_block from public.blocks where id = target_id for update;
  if target_block.id is null or target_block.draw_version <= 0 then return new; end if;
  select config into cfg from public.block_draw_section_configs where block_id = target_block.id;
  if cfg is null or jsonb_array_length(cfg->'sections') = 0 then return new; end if;
  select * into setup from public.show_score_block_setups where block_id = target_block.id for update;
  if setup.block_id is null then raise exception 'DRAW_SECTION_SETUP_MISSING'; end if;
  select coalesce((select d.runs from public.block_draw_section_drafts d where d.block_id = target_block.id), setup.runs) into working_runs;
  select r.run into old_run from jsonb_array_elements(working_runs) r(run)
    where r.run->>'horseId' = new.horse_id::text
      and coalesce(nullif(r.run->>'riderContactId', ''), r.run->>'ownerContactId') = coalesce(new.rider_contact_id, new.owner_contact_id)::text limit 1;
  run_key := coalesce(nullif(old_run->>'blockRunId', '')::uuid, new.id);
  target_section := cfg->'overrides'->>run_key::text;
  if target_section is null then
    select item.section->>'id' into target_section
      from jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality)
      where exists (select 1 from public.entries e join public.classes c on c.id = e.class_id
        where c.block_id = target_block.id and e.horse_id = new.horse_id
          and coalesce(e.rider_contact_id, e.owner_contact_id) = coalesce(new.rider_contact_id, new.owner_contact_id)
          and e.status in ('active', 'completed') and item.section->'classIds' ? e.class_id::text)
      order by item.ordinality limit 1;
  end if;
  select item.ordinality, concat('Section ', item.ordinality, case when nullif(btrim(item.section->>'subtitle'), '') is not null then ' — ' || btrim(item.section->>'subtitle') else '' end)
    into target_index, section_label from jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality)
    where item.section->>'id' = target_section;
  if target_index is null then raise exception 'DRAW_SECTION_UNASSIGNED'; end if;
  previous_index := case when old_run is null then null else (select item.ordinality from jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality) where item.section->>'id' = old_run->>'sectionId') end;
  if old_run is not null and previous_index is null then raise exception 'DRAW_SECTION_INVALID_PUBLISHED_RUNS'; end if;
  if old_run is not null and previous_index <> target_index and exists (select 1 from public.scored_runs where run_id = run_key) then
    raise exception 'DRAW_SECTION_ALREADY_STARTED';
  end if;
  select coalesce(jsonb_agg(r.run order by r.ordinality), '[]'::jsonb) into remaining
    from jsonb_array_elements(working_runs) with ordinality r(run, ordinality)
    where old_run is null or r.run is distinct from old_run;
  if old_run is not null and previous_index = target_index then
    selected_draw := (old_run->>'draw')::numeric;
  else
    -- Place before the first or after the last team of the target section.
    select max((r.run->>'draw')::numeric) into left_draw
      from jsonb_array_elements(remaining) r(run)
      join lateral jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality) on item.section->>'id' = r.run->>'sectionId'
      where item.ordinality < target_index or (new.late_draw_placement = 'end' and item.ordinality = target_index);
    select min((r.run->>'draw')::numeric) into right_draw
      from jsonb_array_elements(remaining) r(run)
      join lateral jsonb_array_elements(cfg->'sections') with ordinality item(section, ordinality) on item.section->>'id' = r.run->>'sectionId'
      where item.ordinality > target_index or (new.late_draw_placement <> 'end' and item.ordinality = target_index);
    left_draw := coalesce(left_draw, 0);
    if right_draw is null then
      selected_draw := left_draw + 1;
    else
      if right_draw - left_draw < 0.02 then raise exception 'DRAW_SECTION_NO_NUMBERING_SPACE'; end if;
      selected_draw := case when new.late_draw_placement = 'end' then left_draw + 0.01 else right_draw - 0.01 end;
    end if;
  end if;
  select * into class_item from public.classes where id = new.class_id;
  select h.name into horse_name from public.horses h where h.id = new.horse_id;
  select concat_ws(' ', c.first_name, c.middle_name, c.last_name) into rider_name from public.contacts c where c.id = coalesce(new.rider_contact_id, new.owner_contact_id);
  select concat_ws(' ', c.first_name, c.middle_name, c.last_name) into owner_name from public.contacts c where c.id = new.owner_contact_id;
  next_run := coalesce(old_run, jsonb_build_object(
    'id', run_key, 'runId', run_key, 'blockRunId', run_key, 'entryId', new.id,
    'classId', target_block.id, 'divisionId', new.class_id, 'horseId', new.horse_id,
    'riderContactId', new.rider_contact_id, 'ownerContactId', new.owner_contact_id,
    'payerContactId', new.payer_contact_id, 'backNumber', coalesce(new.entry_number::text, ''),
    'rider', coalesce(rider_name, ''), 'horse', coalesce(horse_name, ''), 'owner', coalesce(owner_name, ''),
    'entryIds', '[]'::jsonb, 'divisionIds', '[]'::jsonb, 'divisionNames', '[]'::jsonb,
    'classCodes', '[]'::jsonb, 'isLate', true, 'drawGroup', 'late', 'latePlacement', new.late_draw_placement));
  next_run := next_run || jsonb_build_object('draw', selected_draw, 'order', selected_draw, 'sectionId', target_section, 'sectionLabel', section_label,
    'entryIds', coalesce(next_run->'entryIds', '[]'::jsonb) || jsonb_build_array(new.id),
    'divisionIds', case when coalesce(next_run->'divisionIds', '[]'::jsonb) ? new.class_id::text then next_run->'divisionIds' else coalesce(next_run->'divisionIds', '[]'::jsonb) || jsonb_build_array(new.class_id) end,
    'divisionNames', case when coalesce(next_run->'divisionIds', '[]'::jsonb) ? new.class_id::text then next_run->'divisionNames' else coalesce(next_run->'divisionNames', '[]'::jsonb) || jsonb_build_array(concat_ws(' - ', nullif(class_item.code, ''), class_item.name)) end,
    'classCodes', case when nullif(class_item.code, '') is null or coalesce(next_run->'classCodes', '[]'::jsonb) ? class_item.code then coalesce(next_run->'classCodes', '[]'::jsonb) else coalesce(next_run->'classCodes', '[]'::jsonb) || jsonb_build_array(class_item.code) end);
  select jsonb_agg(r.run order by (r.run->>'draw')::numeric) into updated_runs
    from jsonb_array_elements(remaining || jsonb_build_array(next_run)) r(run);
  if old_run is null or previous_index <> target_index then
    if exists (
      with ordered as (
        select r.run, row_number() over (order by (r.run->>'draw')::numeric) position
        from jsonb_array_elements(updated_runs) r(run)
      )
      select 1 from ordered candidate join ordered other on other.run->>'id' <> candidate.run->>'id'
      where candidate.run->>'id' = run_key::text
        and coalesce(nullif(other.run->>'riderContactId', ''), other.run->>'ownerContactId') = coalesce(new.rider_contact_id, new.owner_contact_id)::text
        and abs(other.position - candidate.position) < 9
    ) then raise exception 'DRAW_SECTION_RIDER_SPACING'; end if;
  end if;
  insert into public.block_run_entries(block_run_id, run_id, show_id, block_id, order_of_go)
    values (run_key, run_key, new.show_id, target_block.id, selected_draw)
    on conflict (block_run_id) do update set order_of_go = excluded.order_of_go;
  insert into public.block_run_class_entries(block_run_id, entry_id) values (run_key, new.id) on conflict do nothing;
  insert into public.block_draw_section_drafts(block_id, runs) values (target_block.id, updated_runs)
    on conflict (block_id) do update set runs = excluded.runs;
  update public.blocks set draw_version = draw_version + 1 where id = target_block.id;
  return new;
end $$;
revoke all on function public.draw_section_append_late_entry() from public, anon, authenticated;
create trigger draw_section_append_late_entry after insert on public.entries
  for each row execute function public.draw_section_append_late_entry();

-- Publishing swaps in the pending order atomically before the existing
-- publication function snapshots it. ShowScore continues to see the official
-- setup while the new draw awaits publication.
alter function public.publish_block_draw(uuid) rename to publish_block_draw_without_sections;
revoke all on function public.publish_block_draw_without_sections(uuid) from public, anon, authenticated, service_role;
create function public.publish_block_draw(p_block uuid) returns public.block_draw_publications
language plpgsql security definer set search_path = '' as $$
declare target public.blocks; pending jsonb; publication public.block_draw_publications;
begin
  select * into target from public.blocks where id = p_block;
  if auth.uid() is null or public.current_profile_id() is null or target.id is null or not (
    public.is_platform_admin() or public.is_org_member(target.organization_id, array['admin', 'secretary']) or public.has_show_role(target.show_id, array['secretary'])
  ) then
    raise exception 'CONTROL_ROOM_FORBIDDEN' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('draw-section:' || p_block::text, 0));
  select runs into pending from public.block_draw_section_drafts where block_id = p_block for update;
  if pending is not null then
    if exists (
      select 1 from public.show_score_block_setups s, jsonb_array_elements(s.runs) original(run)
      join public.block_draw_started_sections started on started.block_id = p_block and started.section_id = original.run->>'sectionId'
      where s.block_id = p_block and not exists (
        select 1 from jsonb_array_elements(pending) draft(run)
        where coalesce(draft.run->>'blockRunId', draft.run->>'id') = coalesce(original.run->>'blockRunId', original.run->>'id')
          and draft.run->>'sectionId' = original.run->>'sectionId'
          and (draft.run->>'draw')::numeric = (original.run->>'draw')::numeric
          and coalesce(draft.run->'entryIds', '[]'::jsonb) = coalesce(original.run->'entryIds', '[]'::jsonb)
      )
    ) or exists (
      select 1 from jsonb_array_elements(pending) draft(run)
      join public.block_draw_started_sections started on started.block_id = p_block and started.section_id = draft.run->>'sectionId'
      where not exists (select 1 from public.show_score_block_setups s, jsonb_array_elements(s.runs) original(run)
        where s.block_id = p_block and coalesce(original.run->>'blockRunId', original.run->>'id') = coalesce(draft.run->>'blockRunId', draft.run->>'id'))
    ) then raise exception 'DRAW_SECTION_ALREADY_STARTED'; end if;
    insert into public.block_draw_publication_leases(block_id, transaction_id) values (p_block, txid_current());
    update public.show_score_block_setups set runs = pending where block_id = p_block;
    delete from public.block_draw_publication_leases where block_id = p_block and transaction_id = txid_current();
  end if;
  publication := public.publish_block_draw_without_sections(p_block);
  delete from public.block_draw_section_drafts where block_id = p_block;
  return publication;
end $$;
revoke all on function public.publish_block_draw(uuid) from public, anon, authenticated, service_role;
grant execute on function public.publish_block_draw(uuid) to authenticated;

-- Preserve the existing presentation draw's authorization and data enrichment,
-- then attach section labels from the same generated or published snapshot.
alter function public.get_presentation_draw(uuid, text) rename to get_presentation_draw_without_sections;
do $rewrite$
declare source text; old_text text := 'select runs into raw_runs from public.show_score_block_setups where block_id=b.id;';
begin
  select pg_get_functiondef('public.get_presentation_draw_without_sections(uuid,text)'::regprocedure) into source;
  if position(old_text in source) = 0 then raise exception 'DRAW_SECTION_PRESENTATION_CONTRACT_CHANGED'; end if;
  source := replace(source, old_text, 'select coalesce((select d.runs from public.block_draw_section_drafts d where d.block_id=b.id), (select setup.runs from public.show_score_block_setups setup where setup.block_id=b.id)) into raw_runs;');
  execute source;
end $rewrite$;
create function public.get_presentation_draw(p_block uuid, p_source text default 'auto') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; snapshot jsonb; rows_with_sections jsonb;
begin
  result := public.get_presentation_draw_without_sections(p_block, p_source);
  if result->>'source' = 'published' then
    select runs into snapshot from public.block_draw_publications
      where block_id = p_block and version = (result->>'version')::integer;
  else
    select coalesce((select runs from public.block_draw_section_drafts where block_id = p_block), (select runs from public.show_score_block_setups where block_id = p_block)) into snapshot;
  end if;
  select coalesce(jsonb_agg(row_data.item || jsonb_build_object('section_label', raw.item->>'sectionLabel') order by row_data.ordinality), '[]'::jsonb)
    into rows_with_sections
    from jsonb_array_elements(result->'rows') with ordinality row_data(item, ordinality)
    left join jsonb_array_elements(coalesce(snapshot, '[]'::jsonb)) with ordinality raw(item, ordinality)
      on raw.ordinality = row_data.ordinality;
  return jsonb_set(result, '{rows}', rows_with_sections);
end $$;
revoke all on function public.get_presentation_draw(uuid, text) from public, anon, authenticated;
grant execute on function public.get_presentation_draw(uuid, text) to authenticated;

notify pgrst, 'reload schema';
