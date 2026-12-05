#!/usr/bin/env bash
# One presence run with resource sampling + Redis command stats. Usage: run-pres.sh <label> <presbench args...>
cd "$(dirname "$0")"; label=$1; shift
docker exec "$REDIS_C" redis-cli CONFIG RESETSTAT >/dev/null
powershell -NoProfile -File sampler.ps1 -AppPid "$APP_PID" -Redis "$REDIS_C" -Mongo "$MONGO_C" -Out "results/res-$label.csv" -Seconds 110 &
node presbench.mjs --label "$label" "$@" | grep -v '^onlineUsers'
docker exec "$REDIS_C" redis-cli INFO commandstats | grep -E "evalsha|incr|getdel|publish" > "results/redis-cmdstats-$label.txt"
kill %1 2>/dev/null; wait 2>/dev/null
