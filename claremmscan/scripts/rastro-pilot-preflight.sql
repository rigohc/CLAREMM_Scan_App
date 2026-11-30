\set ON_ERROR_STOP on
begin transaction isolation level repeatable read read only;
set local statement_timeout = '30s';

select current_database(), current_setting('server_version'), transaction_timestamp() as checked_at;

select table_schema, table_name, column_name, data_type, udt_name
from information_schema.columns
where table_schema in ('public','rastro_private','supabase_migrations')
   or (table_schema='storage' and table_name in ('buckets','objects'))
order by table_schema, table_name, ordinal_position;

select n.nspname as schema, c.relname as relation, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.reloptions, c.relacl
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','rastro_private','storage') and c.relkind in ('r','p','v')
order by n.nspname, c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_catalog.pg_policies where schemaname in ('public','rastro_private','storage')
order by schemaname, tablename, policyname;

select n.nspname as schema, p.oid::regprocedure as signature, p.prosecdef, p.proacl,
  md5(pg_catalog.pg_get_functiondef(p.oid)) as definition_fingerprint
from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','rastro_private') and p.prokind in ('f','p')
order by 1,2;

select n.nspname as schema, c.relname as relation, t.tgname, t.tgenabled, pg_catalog.pg_get_triggerdef(t.oid)
from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','rastro_private','storage') and not t.tgisinternal
order by 1,2,3;

select b.id, b.public, count(o.id) as objects
from storage.buckets b left join storage.objects o on o.bucket_id=b.id
group by b.id,b.public order by b.id;

select case when to_regclass('supabase_migrations.schema_migrations') is not null then
  'select version from supabase_migrations.schema_migrations order by version'
  else 'select ''registro_de_migraciones_no_disponible'' as status' end
\gexec
rollback;
