import { readFile } from 'node:fs/promises';

export async function installRastroFixture(database, { embedded = false } = {}) {
  const exec = sql => embedded ? database.exec(sql) : database.query(sql);
  await exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('rastro_fixture.user_id', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, metadata jsonb, created_at timestamptz not null default now(),
      primary key (bucket_id, name));
    alter table storage.objects enable row level security;
  `);
  for (const name of ['relational-schema.sql', 'saz-registered-schema.sql', 'relational-product-images.sql',
    'corridas-schema.sql', 'relational-stock-increase.sql', 'rastro-catalog-commands.sql']) {
    const sql = await readFile(new URL('../supabase/' + name, import.meta.url), 'utf8');
    await exec(embedded ? sql.replace(/^create extension if not exists pgcrypto;\s*$/gm, '') : sql);
  }
}
