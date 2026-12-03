#!/usr/bin/env bash
# Scenario A main series: 3 interleaved repetitions x {10,25,50,100} users, rooms of 10, 1 msg/s/user.
cd "$(dirname "$0")"
for rep in 1 2 3; do
  for n in 10 25 50 100; do
    bash run-msg.sh "A-u${n}-r${rep}" "$n" 10 1 5 30 || echo "run failed A-u${n}-r${rep}"
    sleep 5
  done
done
echo SERIES-DONE
