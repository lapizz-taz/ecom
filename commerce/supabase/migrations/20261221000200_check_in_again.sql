-- =============================================================================
-- Check in again after checking out, as often as needed in a day (6 Dec 2026).
--
-- Before, one check-in per day: someone who checked out (by mistake, or to step out) could not check in again
-- ("you already checked in at 08:35 PM") and, with "Require check-in to work" on, could do no work for the rest
-- of the day. Now a check-in after a check-out on the same day continues that day:
--   * the day keeps its first check-in, and so its late minutes;
--   * the time between the check-out and the new check-in is recorded as a break, as the store asked: it counts
--     in the day's breaks, the break limit and the worked hours (worked = first check-in to last check-out, less
--     every break);
--   * the day is open again until the next check-out, which works out the hours and the status (present, late,
--     half day) again;
--   * coming back after the shift's scheduled end keeps the day open (no automatic check-out at an end that has
--     already passed).
-- While checked in, another check-in is still refused. HR can still record a day by hand. Safe to re-run.
-- =============================================================================

create or replace function public.hr_check_in(p_note text default null)
returns public.hr_attendance
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_shift public.hr_shifts := public._hr_shift_of(auth.uid());
  v_today date := public._hr_today();
  v_row public.hr_attendance;
  v_score record;
  v_end timestamptz;
begin
  if not public.is_staff() then
    raise exception 'PERMISSION_DENIED: staff only' using errcode = '42501';
  end if;
  if not coalesce((public.get_setting('hr') ->> 'allow_self_check_in')::boolean, true) then
    raise exception 'VALIDATION: check-in is done by HR in this store' using errcode = '22023';
  end if;
  select * into v_row from public.hr_attendance where profile_id = auth.uid() and work_date = v_today for update;
  if v_row.check_in_at is not null and v_row.check_out_at is null then
    raise exception 'VALIDATION: you are already checked in (since %)', to_char(v_row.check_in_at at time zone public.store_timezone(), 'HH12:MI AM')
      using errcode = '22023';
  end if;

  if v_row.check_in_at is not null then
    -- Back after a check-out: the time away is a break, and the day goes on from its first check-in.
    insert into public.hr_breaks(attendance_id, profile_id, kind, started_at, ended_at, ended_by)
    values (v_row.id, auth.uid(), 'MANUAL', least(v_row.check_out_at, now()), now(), 'SELF');
    if v_shift.id is not null then
      select b.ends_at into v_end from public._hr_shift_bounds(v_shift, v_row.work_date) b;
    end if;
    -- A half day was worked out at the check-out; the day is not over yet, so it is present or late again.
    select * into v_score from public._hr_score(v_shift, v_row.work_date, v_row.check_in_at, null);
    update public.hr_attendance set
      check_out_at = null, checkout_source = null, worked_minutes = null,
      status = case when status = 'HALF_DAY' then v_score.status else status end,
      break_minutes = public._hr_break_total(v_row.id),
      keep_open_today = keep_open_today or (v_end is not null and now() >= v_end),
      note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note), source = 'SELF', updated_by = auth.uid()
    where id = v_row.id
    returning * into v_row;
    return v_row;
  end if;

  select * into v_score from public._hr_score(v_shift, v_today, now(), null);
  insert into public.hr_attendance(profile_id, work_date, check_in_at, status, late_minutes, note, source, updated_by)
  values (auth.uid(), v_today, now(), v_score.status, v_score.late_minutes, nullif(trim(coalesce(p_note, '')), ''), 'SELF', auth.uid())
  on conflict (profile_id, work_date) do update
    set check_in_at = excluded.check_in_at, status = excluded.status, late_minutes = excluded.late_minutes,
        note = coalesce(excluded.note, public.hr_attendance.note), source = 'SELF', updated_by = auth.uid()
  returning * into v_row;
  return v_row;
end;
$$;

select public._tenancy_own_functions();
