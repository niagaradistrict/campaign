-- West Side Buffalo corridor map: what people report about the business corridors.
-- Lives in its own database (westsidebuffalo) with its own user, apart from the
-- campaign's sign-up database and from every Diversely database, so the map and
-- its data can be handed to another organization later without untangling anything.
create table if not exists reports (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  kind         text not null check (kind in ('add', 'fix', 'closed', 'empty', 'note')),
  place_id     text not null default '',   -- for fix/closed: the listing it is about (e.g. "osm-12" or "r-40")
  lat          double precision not null,
  lon          double precision not null,
  name         text not null default '',   -- business name (add, fix)
  cat          text not null default '',   -- food | shop | service | community (add, fix)
  type_label   text not null default '',   -- "Bakery", "Barber" (add, fix)
  address      text not null default '',   -- street address or cross streets, as typed
  note         text not null default '',   -- what the person wrote
  contact_name text not null default '',   -- optional; never shown on the map
  contact      text not null default '',   -- optional email or phone; never shown on the map
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_at  timestamptz,
  review_note  text not null default '',
  ip           text not null default '',
  user_agent   text not null default ''
);
create index if not exists reports_status on reports (status, created_at desc);

-- A sixth kind: a photo of a place that is already on the map.
alter table reports drop constraint if exists reports_kind_check;
alter table reports add constraint reports_kind_check check (kind in ('add', 'fix', 'closed', 'empty', 'note', 'photo'));

-- Photos sent with a report (up to 3, JPEG, made smaller in the browser). Kept in the database so the
-- map's data stays in one place. A photo is public only while its report is approved.
create table if not exists report_photos (
  id         bigserial primary key,
  report_id  bigint not null references reports(id) on delete cascade,
  name       text not null unique,          -- random; the photo's address is /api/reports/photo/<name>.jpg
  bytes      bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists report_photos_report on report_photos (report_id);
