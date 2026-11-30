#!/usr/bin/env bash
set -euo pipefail
source_project=${1:?Proyecto fuente de prueba}
target_project=${2:?Proyecto destino nuevo de prueba}
source_status=${3:?Archivo de estado de la fuente}
target_status=${4:?Archivo de estado del destino}
folder=${5:?Carpeta privada del respaldo}
[[ $source_project =~ ^rastro-(rc|phase71)[a-z0-9-]*$ && $target_project =~ ^rastro-rc-restore[a-z0-9-]*$ ]]
[[ $source_project != "$target_project" ]]
source_db=supabase_db_$source_project
target_db=supabase_db_$target_project
umask 077
mkdir -p "$folder"
[[ ! -e $folder/db.dump && ! -e $folder/inventory.json ]]
sql() { docker exec "$1" psql -U postgres -AtXq -v ON_ERROR_STOP=1 -c "$2"; }
[[ $(sql "$target_db" "select count(*) from public.organizations") == 0 ]]
[[ $(sql "$target_db" "select count(*) from auth.users") == 0 ]]
[[ $(sql "$source_db" "select count(*) from rastro_private.jobs where state='running'") == 0 ]]
start=$SECONDS
node claremmscan/tests/rastro-rc-backup.mjs export "$source_status" "$folder"
docker exec "$source_db" pg_dump -U postgres -Fc --data-only --no-owner --no-privileges \
  --table='public.*' --table='rastro_private.*' --table=auth.users --table=auth.identities > "$folder/db.dump"
echo "exportSeconds=$((SECONDS-start))"
start=$SECONDS
# La única fila inicial del plan se repone desde el respaldo de la fuente.
sql "$target_db" "delete from rastro_private.plans where id='pilot' and not exists(select 1 from rastro_private.tenants)"
docker exec -i "$target_db" pg_restore -U supabase_admin -d postgres --data-only --disable-triggers \
  --no-owner --no-privileges --exit-on-error --single-transaction < "$folder/db.dump"
node claremmscan/tests/rastro-rc-backup.mjs restore "$target_status" "$folder"
echo "restoreSeconds=$((SECONDS-start))"
