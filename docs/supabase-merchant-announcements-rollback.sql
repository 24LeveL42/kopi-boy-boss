-- ============================================================================
-- ROLLBACK for docs/supabase-merchant-announcements.sql.
-- Run in the Supabase SQL editor as ONE script, only if you want merchant
-- announcements gone. Success ends with:
--   MERCHANT ANNOUNCEMENTS REMOVED
--
-- It DELETES every merchant announcement, every dismissal and every "sent"
-- tick, then drops the three tables and the three functions that file made
-- (the guard trigger goes with its table). Nothing else is touched: no
-- profile, kitchen, rider announcement or any other table, policy or
-- function. Safe to run twice (the second run finds nothing to drop).
--
-- Afterwards Boss's Merchant Announcements page says "not installed", and
-- the Partner app's merchant banner and pages show nothing (they treat a
-- missing table as "no announcements").
-- ============================================================================

begin;

drop table if exists public.merchant_announcement_sends;
drop table if exists public.merchant_announcement_dismissals;
drop table if exists public.merchant_announcements;
drop function if exists public.dismiss_merchant_announcement(uuid);
drop function if exists public.merchant_announcement_is_for_me(text);
drop function if exists public.merchant_announcements_guard();

do $$
begin
  if to_regclass('public.merchant_announcements') is not null
     or to_regclass('public.merchant_announcement_dismissals') is not null
     or to_regclass('public.merchant_announcement_sends') is not null
     or to_regprocedure('public.dismiss_merchant_announcement(uuid)') is not null
     or to_regprocedure('public.merchant_announcement_is_for_me(text)') is not null
     or to_regprocedure('public.merchant_announcements_guard()') is not null then
    raise exception 'Stopped: something was not removed; nothing was changed';
  end if;
end;
$$;

commit;

select 'MERCHANT ANNOUNCEMENTS REMOVED' as result;
