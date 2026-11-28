-- Glayr permanent record (Supabase / Postgres). SQLite stays the live engine; the server copies rows here.
-- Run once in the Supabase SQL editor. Row Level Security is on with no policies: only the server's
-- secret key (which bypasses RLS) can read or write. Nothing here can move money.

create table if not exists public.glayr_receipts (
  id bigint primary key,
  kind text not null,
  payload_json text not null,   -- masked payload that was signed
  signature text not null,      -- HMAC-SHA256 signature
  ed25519_sig text,             -- Ed25519 signature (public key: GET /receipts/public-key)
  created_at bigint not null    -- ms since epoch
);

create table if not exists public.glayr_evidence (
  id bigint primary key,
  masked_text text not null,    -- names masked, as stored by Guard
  deleted_by_sender integer not null default 0,
  created_at bigint not null
);

create table if not exists public.glayr_audit (
  id bigint primary key,
  ts bigint not null,
  actor text not null,
  action text not null,
  details_json text not null
);

alter table public.glayr_receipts enable row level security;
alter table public.glayr_evidence enable row level security;
alter table public.glayr_audit enable row level security;
