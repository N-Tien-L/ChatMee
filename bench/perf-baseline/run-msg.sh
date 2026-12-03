#!/usr/bin/env bash
# One messaging run with resource sampling, Redis command stats and mid-run thread dumps.
# Usage: run-msg.sh <label> <users> <room-size> <rate> <warmup-s> <duration-s>
# Env:   APP_PID REDIS_C MONGO_C (see README.md)
set -u
cd "$(dirname "$0")"
label=$1; users=$2; room=$3; rate=$4; warm=$5; dur=$6
: "${APP_PID:?}"; : "${REDIS_C:?}"; : "${MONGO_C:?}"
mkdir -p results
total=$((warm + dur + 8 + users / 5 + 25))
docker exec "$REDIS_C" redis-cli CONFIG RESETSTAT >/dev/null
powershell -NoProfile -File sampler.ps1 -AppPid "$APP_PID" -Redis "$REDIS_C" -Mongo "$MONGO_C" -Out "results/res-$label.csv" -Seconds "$total" &
SAMP=$!
(
  sleep $((warm + dur / 2 + 6 + users / 10))
  for i in 1 2 3; do jcmd "$APP_PID" Thread.print > "results/threads-$label-$i.txt" 2>&1; sleep 1; done
) &
node msgbench.mjs --users "$users" --room-size "$room" --rate "$rate" --warmup "$warm" --duration "$dur" --label "$label"
docker exec "$REDIS_C" redis-cli INFO commandstats | grep -E "evalsha|eval|incr|expire|getdel|publish|^# " > "results/redis-cmdstats-$label.txt"
wait $SAMP 2>/dev/null
