-- Visitors: the Main Admin may correct or delete a visitor record; every such change is kept
-- (old -> new, or the whole deleted record) in visitor_changes, so nothing is lost.
--
-- Why: registers_immutability.sql made visitor records permanent (only the exit could be
-- recorded), so the Main Admin's Edit and Delete on the visitor register were always rejected.
--
-- How the portal makes such a change (src/server/actions/outsiders.ts, ADMIN role only),
-- inside the same transaction as the UPDATE / DELETE:
--   SELECT set_config('gp.visitor_change', '<reason>', true);
-- The setting lasts only for that transaction. Without it the old rules still apply:
-- guards can only record the exit, and nobody can delete.
--
-- Idempotent: safe to run again.

create table if not exists public.visitor_changes (
  id          bigserial primary key,
  outsider_id text not null,
  action      text not null,
  reason      text not null,
  old_values  jsonb not null,
  new_values  jsonb,
  changed_at  timestamptz not null default now()
);
create index if not exists visitor_changes_outsider_idx on public.visitor_changes (outsider_id, changed_at desc);
alter table public.visitor_changes enable row level security;
revoke all on public.visitor_changes from anon, authenticated;
revoke all on sequence public.visitor_changes_id_seq from anon, authenticated;

-- The history itself is append-only
drop trigger if exists gp_visitor_changes_immutable on public.visitor_changes;
create trigger gp_visitor_changes_immutable
  before update or delete on public.visitor_changes
  for each row execute function public.gp_block_change();

create or replace function public.gp_outsider_locked()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  why text := nullif(current_setting('gp.visitor_change', true), '');
begin
  -- Main Admin correction: allowed, and the old values are kept
  if why is not null then
    insert into public.visitor_changes (outsider_id, action, reason, old_values, new_values)
    values (old.id, 'UPDATE', left(why, 300), to_jsonb(old), to_jsonb(new));
    return new;
  end if;

  -- The guard who registered the visitor may later be removed; the name snapshot stays.
  if new.recorded_by_id is null and old.recorded_by_id is not null
     and (to_jsonb(new) - 'recorded_by_id') = (to_jsonb(old) - 'recorded_by_id') then
    return new;
  end if;

  if old.status = 'INSIDE' and new.status = 'EXITED' and new.exit_time is not null
     and (to_jsonb(new) - 'status' - 'exit_time') = (to_jsonb(old) - 'status' - 'exit_time') then
    return new;
  end if;

  raise exception 'Visitor records are permanent and cannot be changed (visitor %)', old.id
    using errcode = 'insufficient_privilege';
end;
$$;

create or replace function public.gp_outsider_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  why text := nullif(current_setting('gp.visitor_change', true), '');
begin
  if why is null then
    raise exception 'Visitor records are permanent and cannot be deleted (visitor %)', old.id
      using errcode = 'insufficient_privilege';
  end if;
  -- The whole record is kept before it goes
  insert into public.visitor_changes (outsider_id, action, reason, old_values)
  values (old.id, 'DELETE', left(why, 300), to_jsonb(old));
  return old;
end;
$$;

drop trigger if exists gp_outsiders_no_delete on public.outsiders;
create trigger gp_outsiders_no_delete
  before delete on public.outsiders
  for each row execute function public.gp_outsider_delete();

revoke all on function public.gp_outsider_locked() from public, anon, authenticated;
revoke all on function public.gp_outsider_delete() from public, anon, authenticated;
