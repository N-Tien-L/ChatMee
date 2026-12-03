# Performance baseline harness (isolated from application code)

Local-only. Targets the loopback e2e stack (`E2eApplication --preview`: Testcontainers mongo:7 + redis:7, synthetic OAuth provider). `lib.mjs` refuses non-loopback targets. Uses `ws` from `frontend/node_modules`; no dependency was added.

## Reproduce

```bash
# 1. Start the stack (preview mode = 30 min HTTP session; the default e2e 60 s session timeout would close sockets mid-run)
cd backend && ./mvnw -B spring-boot:test-run -Dspring-boot.run.main-class=com.lnt.chatmee.e2e.E2eApplication -Dspring-boot.run.arguments=--preview
# 2. Find the app JVM pid (child of the maven java) and the two container names
docker ps --format '{{.Names}} {{.Image}}'          # mongo:7 and redis:7
export APP_PID=<pid> REDIS_C=<redis container> MONGO_C=<mongo container>
# 3. Series (each run writes results/*.csv; run ONE series at a time)
cd bench/perf-baseline
bash series-a.sh      # A: 10/25/50/100 users, rooms of 10, 1 msg/s/user, 5 s warm-up + 30 s, 3 reps
bash series-d.sh      # D: one-factor diagnostics around the 100 msg/s knee
bash series-b.sh      # B: presence storm (50..400) and churn (25..100), 3 reps
bash run-dense.sh <label> <users> <rate>          # diagnostic only: ~35 thread dumps (perturbs timing)
bash run-pres-dense.sh <label> --mode churn --users 100 --duration 30 --hold 300 --gap 400
node summarize.mjs    # -> results/summary.md
```

Raw data: `results/messaging.csv`, `results/presence.csv`, `results/res-*.csv` (JVM/Redis/Mongo samples), `results/redis-cmdstats-*.txt`, `results/threads-*`, `results/dense-*`, `results/pilot/` (harness smoke runs, excluded from analysis).
