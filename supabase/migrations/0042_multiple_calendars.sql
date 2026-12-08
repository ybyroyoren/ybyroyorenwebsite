-- Several Google calendars: closed events, open events, open meals, general, and one per team member.
-- Same architecture as the rest: RLS enabled, no policies, server-role only. ASCII only (pasted via clipboard).

begin;

create table calendars (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('events_closed', 'events_open', 'meals', 'general', 'personal')),
  -- the team member's name for personal calendars; the fixed calendars are named by the site
  name text not null default '',
  google_calendar_id text not null default '',
  color text not null default '',
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index calendars_fixed_kind_idx on calendars(kind) where kind <> 'personal';
create unique index calendars_google_id_idx on calendars(google_calendar_id) where google_calendar_id <> '';
alter table calendars enable row level security;

insert into calendars (kind, sort) values ('events_closed', 1), ('events_open', 2), ('meals', 3), ('general', 4);

-- the calendar that is connected today becomes the general one
update calendars
set google_calendar_id = coalesce((select trim(value) from integration_settings where name = 'GOOGLE_CALENDAR_ID'), '')
where kind = 'general';

-- empty = the general calendar
alter table calendar_entries add column calendar_id uuid references calendars(id) on delete set null;

-- which Google calendar each copy lives in (empty = the general calendar)
alter table calendar_sync_links add column google_calendar_id text not null default '';
update calendar_sync_links set google_calendar_id = coalesce((select google_calendar_id from calendars where kind = 'general'), '');
alter table calendar_sync_links drop constraint if exists calendar_sync_links_google_event_id_key;
alter table calendar_sync_links add constraint calendar_sync_links_calendar_event_key unique (google_calendar_id, google_event_id);

commit;
