#!/usr/bin/env bash
# Diagnostic (perturbs timing): ~35 thread dumps during steady state to estimate inbound-worker busy fraction.
# Usage: run-dense.sh <label> <users> <rate>   Env: APP_PID
cd "$(dirname "$0")"; label=$1; users=$2; rate=$3; mkdir -p results/dense-$label
( sleep $((16 + users/10)); for i in $(seq 1 35); do jcmd "$APP_PID" Thread.print > results/dense-$label/t$i.txt 2>&1; sleep 0.3; done ) &
node msgbench.mjs --users "$users" --room-size 10 --rate "$rate" --warmup 5 --duration 30 --label "$label" --out ./results/dense-
wait
