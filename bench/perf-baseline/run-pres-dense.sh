#!/usr/bin/env bash
# Diagnostic (perturbs timing): thread dumps every ~0.25 s during presence churn. Env: APP_PID
cd "$(dirname "$0")"; label=$1; shift; mkdir -p results/dense-$label
( sleep 14; for i in $(seq 1 60); do jcmd "$APP_PID" Thread.print > results/dense-$label/t$i.txt 2>&1; sleep 0.2; done ) &
node presbench.mjs --label "$label" --out "./results/dense-$label/" "$@" | grep -v '^onlineUsers' | cut -c1-80
wait
