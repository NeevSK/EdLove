-- Stand-ins for what Supabase provides before our migrations run (roles, auth, storage, cron, net, vault),
-- so the migrations can be replayed on a plain Postgres 16. Only shapes our migrations and API read.
-- auth.sessions carries not_after because Supabase's does and the API reads it.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_admin; create role authenticator; create role supabase_auth_admin; create role supabase_storage_admin; create role dashboard_user; create role pgsodium_keyiduser; create role supabase_realtime_admin; create role powersync_role;
create schema auth; create schema storage; create schema extensions; create schema cron; create schema realtime; create schema net; create schema vault; create schema graphql_public;
create extension if not exists pg_trgm; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists citext; create extension if not exists btree_gist;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now(), updated_at timestamptz, last_sign_in_at timestamptz, deleted_at timestamptz, is_anonymous boolean default false, email_confirmed_at timestamptz, encrypted_password text, aud text, role text, instance_id uuid, is_sso_user boolean default false, banned_until timestamptz);
create table auth.identities (id uuid primary key, user_id uuid, provider text, identity_data jsonb);
create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz, not_after timestamptz, aal text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role', true) $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz, last_accessed_at timestamptz, path_tokens text[]);
create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
create function storage.filename(text) returns text language sql as $$ select $1 $$;
create function storage.extension(text) returns text language sql as $$ select $1 $$;
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
create table cron.job (jobid bigint, jobname text, schedule text, command text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 1000) returns bigint language sql as $$ select 1::bigint $$;
create publication supabase_realtime;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, secret text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
