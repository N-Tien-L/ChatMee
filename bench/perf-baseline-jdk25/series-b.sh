#!/usr/bin/env bash
cd "$(dirname "$0")"
for rep in 1 2 3; do
  for n in 50 100 200 400; do bash run-pres.sh "B-storm-u${n}-r${rep}" --mode storm --users $n || echo failed; sleep 3; done
  for n in 25 50 100; do bash run-pres.sh "B-churn-u${n}-r${rep}" --mode churn --users $n --duration 30 --hold 300 --gap 400 || echo failed; sleep 3; done
done
echo SERIES-DONE
