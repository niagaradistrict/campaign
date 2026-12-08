-- Zayas for Niagara: sign-ups from the website's join form.
-- Lives in its own database (westside2027) with its own user, apart from
-- every Diversely database.
create table if not exists signups (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  name        text not null,
  email       text not null,
  phone       text not null default '',
  address     text not null,
  block       text not null default '',      -- "What should we know about your block?"
  volunteer   boolean not null default false,
  in_district boolean,                       -- filled in by hand or by a later address check
  notes       text not null default '',      -- follow-up notes
  ip          text not null default '',
  user_agent  text not null default ''
);
create index if not exists signups_created on signups (created_at desc);
create index if not exists signups_email on signups (email);

-- Pledges to sign the designating petition, from the /pledge page.
create table if not exists pledges (
  id            bigserial primary key,
  created_at    timestamptz not null default now(),
  name          text not null,                  -- as registered to vote
  address       text not null,
  email         text not null,
  phone         text not null default '',
  says_democrat boolean not null default false, -- ticked "enrolled Democrat in the district"
  can_carry     boolean not null default false, -- offered to collect signatures
  in_district   boolean,                        -- checked against the voter list
  enrolled_dem  boolean,                        -- checked against the voter list
  signed_at     date,                           -- when they signed the petition
  notes         text not null default '',
  ip            text not null default '',
  user_agent    text not null default ''
);
create index if not exists pledges_created on pledges (created_at desc);
create index if not exists pledges_email on pledges (email);

-- Endorsements sent from the /endorsements page. Listed on the site by hand,
-- only after the campaign confirms each one in writing.
create table if not exists endorsements (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  kind        text not null,                   -- organization | business | individual
  org         text not null default '',        -- organization or business name
  name        text not null,                   -- the person sending it
  title       text not null default '',
  email       text not null,
  phone       text not null default '',
  address     text not null default '',
  statement   text not null default '',        -- words they offered to share
  may_list    boolean not null default false,  -- agreed to be listed publicly
  authorized  boolean not null default false,  -- says they can endorse for the org/business
  status      text not null default 'new',     -- new | confirmed | listed | declined
  notes       text not null default '',
  ip          text not null default '',
  user_agent  text not null default ''
);
create index if not exists endorsements_created on endorsements (created_at desc);

-- News: updates, articles and events, written on /news-editor and shown on /news.
create table if not exists news_posts (
  id            bigserial primary key,
  slug          text not null unique,
  kind          text not null default 'update',   -- update | article | event
  title         text not null,
  summary       text not null default '',
  hero          text not null default '',          -- photo address
  body_html     text not null default '',
  event_start   timestamptz,                       -- events only
  event_end     timestamptz,
  location      text not null default '',
  rsvp_url      text not null default '',
  status        text not null default 'draft',     -- draft | published
  published_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists news_posts_pub on news_posts (status, published_at desc);

-- Shared links on the News page: a story from elsewhere, linked out.
alter table news_posts add column if not exists link_url text not null default '';
alter table news_posts add column if not exists source   text not null default '';

-- Donations, for the campaign's records and its filings with the Board of Elections.
-- Entered by hand (checks, cash, in-kind) or imported from the processor's export.
create table if not exists donations (
  id                bigserial primary key,
  received_on       date not null,
  amount            numeric(10,2) not null,              -- gross; in-kind: fair market value
  fee               numeric(10,2) not null default 0,    -- processor fee, reported apart from the gift
  method            text not null default 'actblue',     -- actblue | check | cash | card | in_kind | other
  source_ref        text not null default '',            -- processor receipt ID or check number
  contributor_type  text not null default 'individual',  -- individual | organization | llc | pac | union | other
  first_name        text not null default '',
  last_name         text not null default '',
  org_name          text not null default '',
  address           text not null default '',
  city              text not null default '',
  state             text not null default '',
  zip               text not null default '',
  email             text not null default '',
  phone             text not null default '',
  employer          text not null default '',
  occupation        text not null default '',
  in_kind_description text not null default '',
  refunded          boolean not null default false,
  refunded_on       date,
  notes             text not null default '',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists donations_received on donations (received_on desc);
create index if not exists donations_email on donations (lower(email));
create unique index if not exists donations_ref on donations (method, source_ref) where source_ref <> '';

-- The campaign's own notes on a person, by email (they can appear in sign-ups, pledges, donations and endorsements).
create table if not exists contact_notes (
  email       text primary key,
  notes       text not null default '',
  updated_at  timestamptz not null default now()
);

-- How a confirmed endorsement reads on the site once its status is 'listed'.
alter table endorsements add column if not exists list_group text not null default '';   -- org | biz | people
alter table endorsements add column if not exists list_name  text not null default '';
alter table endorsements add column if not exists list_what  text not null default '';
alter table endorsements add column if not exists list_quote text not null default '';

-- Office logins. Created on the server with `node add-user.js email "Name"`; there is no sign-up page.
create table if not exists office_users (
  id             bigserial primary key,
  email          text not null unique,
  name           text not null default '',
  password_hash  text not null,                    -- scrypt; the password itself is never stored
  role           text not null default 'admin',
  disabled       boolean not null default false,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);
create table if not exists office_sessions (
  token_hash  text primary key,                    -- sha256 of the cookie value
  user_id     bigint not null references office_users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,                -- fixed 12 hours from sign-in
  ip          text not null default '',
  user_agent  text not null default ''
);
create index if not exists office_sessions_user on office_sessions (user_id);

-- Office Settings: team invites, saved connections (API keys) and the automatic emails' wording.
create table if not exists office_invites (
  id           bigserial primary key,
  email        text not null,
  name         text not null default '',
  role         text not null default 'staff',      -- admin | staff
  token_hash   text not null unique,               -- sha256 of the link's token; the token itself is only in the email
  invited_by   text not null default '',
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,               -- 7 days
  accepted_at  timestamptz,
  revoked_at   timestamptz
);
create index if not exists office_invites_email on office_invites (lower(email));
create table if not exists app_settings (
  key         text primary key,
  value       text not null default '',            -- secrets are AES-256-GCM encrypted with SETTINGS_SECRET
  secret      boolean not null default false,
  hint        text not null default '',            -- last characters of a secret, for display
  updated_by  text not null default '',
  updated_at  timestamptz not null default now()
);
create table if not exists email_templates (
  key         text primary key,                    -- pledge_thanks | team_invite
  enabled     boolean not null default false,
  subject     text not null default '',
  fields      jsonb not null default '{}',
  updated_by  text not null default '',
  updated_at  timestamptz not null default now()
);

-- Office Assets: social media, print and brand files the team shares. Files live in ASSETS_DIR (private, not served by nginx);
-- every upload is kept as a version, and the newest version is the asset's current file.
create table if not exists assets (
  id          bigserial primary key,
  title       text not null,
  category    text not null default 'other',       -- social | print | brand | other
  notes       text not null default '',
  created_by  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists asset_files (
  id            bigserial primary key,
  asset_id      bigint not null references assets(id) on delete cascade,
  original_name text not null,
  stored_name   text not null unique,
  ext           text not null,
  bytes         bigint not null,
  width         int,                                -- pixels for images, points for PDFs (first page)
  height        int,
  pages         int,
  has_thumb     boolean not null default false,
  uploaded_by   text not null default '',
  uploaded_at   timestamptz not null default now()
);
create index if not exists asset_files_asset on asset_files (asset_id, id desc);

-- Events can take RSVPs on their own page (a switch per event in the News editor).
alter table news_posts add column if not exists take_rsvps boolean not null default false;
create table if not exists event_rsvps (
  id            bigserial primary key,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  post_id       bigint not null references news_posts(id) on delete cascade,
  name          text not null,
  email         text not null,
  phone         text not null default '',
  guests        int not null default 1,            -- how many are coming, including the person
  wants_updates boolean not null default false,    -- ticked "also send me campaign updates"
  ip            text not null default '',
  user_agent    text not null default ''
);
-- One RSVP per email per event: sending the form again updates it.
create unique index if not exists event_rsvps_one on event_rsvps (post_id, lower(email));
