#!/usr/bin/env bash
set -euo pipefail
project=${1:?ID de instancia sintética local}
[[ $project =~ ^rastro-(phase71|rc)[a-z0-9-]*$ ]]
target=supabase_db_$project
duration=${2:-540}
[[ $duration =~ ^[0-9]+$ ]] && (( duration >= 1 && duration <= 900 ))
deadline=$((SECONDS+duration))
while (( SECONDS < deadline )); do
  docker exec "$target" psql -U postgres -AtXc "
    select json_build_object('at',clock_timestamp(),'walBytes',w.wal_bytes,'walWrites',w.wal_write,
      'database',json_build_object('connections',d.numbackends,'tempBytes',d.temp_bytes,'deadlocks',d.deadlocks),
      'worker', (select coalesce(json_agg(json_build_object('wait',wait_event,'type',wait_event_type,
        'blocked',cardinality(pg_blocking_pids(pid)))),'[]') from pg_stat_activity
        where state='active' and pid<>pg_backend_pid() and query like '%rastro_job_execute%'))
    from pg_stat_wal w cross join pg_stat_database d where d.datname=current_database();"
  docker stats --no-stream --format '{{json .}}' "$target"
  sleep 5
done
