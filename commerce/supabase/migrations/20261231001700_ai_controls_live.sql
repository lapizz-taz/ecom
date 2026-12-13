-- AI Controls work the moment they are pressed (13 Dec 2026, the owner: "these are preset built, no extra publish").
--
-- Live on Sonar, Bangla was chosen in AI Messaging → AI Controls → How it replies and the AI still answered in Banglish:
-- the reply language, Take / Track / Change orders and Showing products were part of the training versions, so a change
-- waited in the draft until someone pressed Publish in Version Control, and the server answers customers from the
-- published version only (_ai_settings in system context reads its snapshot).
--
-- Now a change to any of those five settings is written into the published version as well, whatever page saved it
-- (AI Controls, the setup, the trainer, the builder): customers get it on their next message, no draft, no new version.
-- The shop's own training (notes, approved answers, documents, the product map, the greeting, the hand-over message)
-- still goes through Publish as before.
--
-- Safe to run again. Run after 20261231001600_od_rider_areas.sql.

create or replace function public._ai_controls_live()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.ai_training_versions v
  set snapshot = jsonb_set(coalesce(v.snapshot, '{}'::jsonb), '{settings}',
        coalesce(v.snapshot -> 'settings', '{}'::jsonb) || jsonb_build_object(
          'reply_language', new.reply_language,
          'can_take_orders', new.can_take_orders,
          'can_track_orders', new.can_track_orders,
          'can_change_orders', new.can_change_orders,
          'products', new.products))
  where v.merchant_id = new.merchant_id and v.status = 'PUBLISHED';
  return new;
end;
$$;

drop trigger if exists ai_settings_controls_live on public.ai_settings;
create trigger ai_settings_controls_live
  after update of reply_language, can_take_orders, can_track_orders, can_change_orders, products on public.ai_settings
  for each row
  when (old.reply_language is distinct from new.reply_language
     or old.can_take_orders is distinct from new.can_take_orders
     or old.can_track_orders is distinct from new.can_track_orders
     or old.can_change_orders is distinct from new.can_change_orders
     or old.products is distinct from new.products)
  execute function public._ai_controls_live();

-- Once: what each store already chose on AI Controls reaches its customers now (a choice left waiting in a draft, like
-- Sonar's Bangla, was never published). Only these five settings; nothing else in any version changes.
update public.ai_training_versions v
set snapshot = jsonb_set(coalesce(v.snapshot, '{}'::jsonb), '{settings}',
      coalesce(v.snapshot -> 'settings', '{}'::jsonb) || jsonb_build_object(
        'reply_language', s.reply_language,
        'can_take_orders', s.can_take_orders,
        'can_track_orders', s.can_track_orders,
        'can_change_orders', s.can_change_orders,
        'products', s.products))
from public.ai_settings s
where s.merchant_id = v.merchant_id and v.status = 'PUBLISHED';

select public._tenancy_own_functions();
