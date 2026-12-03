#!/usr/bin/env bash
# Scenario A diagnostic series: vary one factor at a time around the 100-user knee. 3 interleaved reps.
cd "$(dirname "$0")"
for rep in 1 2 3; do
  bash run-msg.sh "D1-u100-room2-r${rep}"  100 2  1   5 30; sleep 5
  bash run-msg.sh "D2-u100-rate0.5-r${rep}" 100 10 0.5 5 30; sleep 5
  bash run-msg.sh "D3-u50-rate2-r${rep}"    50  10 2   5 30; sleep 5
done
echo SERIES-DONE
