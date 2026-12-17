-- Passes: what the person submitted never changes; the portal's own workflow changes are
-- allowed only with a stated reason, and every one is kept (old -> new) in pass_changes.
--
-- Why: registers_immutability.sql locked every pass column, including ones the portal itself
-- must set after the request — the 1-Hour counted from the exit scan (expected_exit / return),
-- over time turning a pass into a Half-Day / Full-Day CL (request_type, number_of_days), a leave
-- ended by "Came to work" (type, request_type, end_date), "I came to college" (pass_kind), a
-- two-step approval rerouted to one approver (approval_mode). Those saves were all rejected.
--
-- How the portal makes such a change (inside the same transaction as the UPDATE):
--   SELECT set_config('gp.pass_change', '<reason>', true);
-- The setting lasts only for that transaction. Without it the change is still rejected.
--
-- Still never changeable by anyone: student_id, faculty_id, purpose, destination, exit_date,
-- contact_number, remarks, created_at, parent_informed, video_call_number, guardian_name,
-- guardian_relation, hostel_incharge_details, warden_details. Passes still cannot be deleted.
--
-- Idempotent: safe to run again.

create table if not exists public.pass_changes (
  id          bigserial primary key,
  permission_id text not null references public.permissions(id),
  reason      text not null,
  old_values  jsonb not null,
  new_values  jsonb not null,
  changed_at  timestamptz not null default now()
);
create index if not exists pass_changes_permission_idx on public.pass_changes (permission_id, changed_at desc);
alter table public.pass_changes enable row level security;
revoke all on public.pass_changes from anon, authenticated;
revoke all on sequence public.pass_changes_id_seq from anon, authenticated;

-- The history itself is append-only
drop trigger if exists gp_pass_changes_immutable on public.pass_changes;
create trigger gp_pass_changes_immutable
  before update or delete on public.pass_changes
  for each row execute function public.gp_block_change();

create or replace function public.gp_permission_submission_locked()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  why text;
begin
  -- What the person submitted: never changes
  if (new.student_id, new.faculty_id, new.purpose, new.destination, new.exit_date,
      new.contact_number, new.remarks, new.created_at, new.parent_informed, new.video_call_number,
      new.guardian_name, new.guardian_relation, new.hostel_incharge_details, new.warden_details)
     is distinct from
     (old.student_id, old.faculty_id, old.purpose, old.destination, old.exit_date,
      old.contact_number, old.remarks, old.created_at, old.parent_informed, old.video_call_number,
      old.guardian_name, old.guardian_relation, old.hostel_incharge_details, old.warden_details)
  then
    raise exception 'Submitted pass details are permanent and cannot be changed (pass %)', old.id
      using errcode = 'insufficient_privilege';
  end if;

  -- The portal's workflow fields: only with a stated reason, and every change is kept
  if (new.type, new.expected_exit, new.expected_return, new.request_type, new.end_date,
      new.number_of_days, new.approval_mode, new.pass_kind)
     is distinct from
     (old.type, old.expected_exit, old.expected_return, old.request_type, old.end_date,
      old.number_of_days, old.approval_mode, old.pass_kind)
  then
    why := nullif(current_setting('gp.pass_change', true), '');
    if why is null then
      raise exception 'Submitted pass details are permanent and cannot be changed (pass %)', old.id
        using errcode = 'insufficient_privilege';
    end if;
    insert into public.pass_changes (permission_id, reason, old_values, new_values)
    values (
      old.id,
      left(why, 300),
      jsonb_build_object('type', old.type, 'expected_exit', old.expected_exit, 'expected_return', old.expected_return,
        'request_type', old.request_type, 'end_date', old.end_date, 'number_of_days', old.number_of_days,
        'approval_mode', old.approval_mode, 'pass_kind', old.pass_kind),
      jsonb_build_object('type', new.type, 'expected_exit', new.expected_exit, 'expected_return', new.expected_return,
        'request_type', new.request_type, 'end_date', new.end_date, 'number_of_days', new.number_of_days,
        'approval_mode', new.approval_mode, 'pass_kind', new.pass_kind)
    );
  end if;
  return new;
end;
$$;

revoke all on function public.gp_permission_submission_locked() from public, anon, authenticated;
-- (the trigger gp_permission_submission_locked on public.permissions already calls this function)
