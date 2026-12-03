# Performance baseline harness (isolated from application code)

Local-only. Targets the loopback e2e stack (`E2eApplication --preview`: Testcontainers mongo:7 + redis:7, synthetic OAuth provider). `lib.mjs` refuses non-loopback targets. Uses `ws` from `frontend/node_modules`; no dependency was added.

## Reproduce

```bash
# 1. Start the stack (preview mode = 30 min HTTP session; the default e2e 60 s session timeout would close sockets mid-run)
cd backend && ./mvnw -B spring-boot:test-run -Dspring-boot.run.main-class=com.lnt.chatmee.e2e.E2eApplication -Dspring-boot.run.arguments=--preview
# 2. Find the app JVM pid (child of the maven java) and the two container names
docker ps --format '{{.Names}} {{.Image}}'          # mongo:7 and redis:7
export APP_PID=<pid> REDIS_C=<redis container> MONGO_C=<mongo container>
# 3. Series (each run appends to results/*.csv; run ONE series at a time; move results/ aside before a new baseline)
cd bench/perf-baseline
bash series-a.sh      # A: 10/25/50/100 users, rooms of 10, 1 msg/s/user, 5 s warm-up + 30 s, 3 reps
bash series-d.sh      # D: one-factor diagnostics around the 100 msg/s knee
bash series-b.sh      # B: presence storm (50..400) and churn (25..100), 3 reps
bash run-dense.sh <label> <users> <rate>          # diagnostic only: ~35 thread dumps (perturbs timing)
bash run-pres-dense.sh <label> --mode churn --users 100 --duration 30 --hold 300 --gap 400
node summarize.mjs --out results/summary-<label>.md   # refuses to overwrite an existing file without --force
```

Committed baselines (the summaries are the only result files in git; raw output is ignored by `.gitignore`):

- `results/summary.md`: JDK 17 baseline.
- `results/summary-jdk25.md`: JDK 25 baseline (CM-122). Its raw data was produced in a separate local copy, `bench/perf-baseline-jdk25/results/`.

Runs before CM-132 (both baselines) counted the final disconnect twice in some churn runs, so `ops/s (churn)` reads up to about one op per user high and the offline delay up to `--gap` ms low. Both baselines share this, so they stay comparable with each other but not with runs made after CM-132.

Raw data (local only): `results/messaging.csv`, `results/presence.csv`, `results/res-*.csv` (JVM/Redis/Mongo samples), `results/redis-cmdstats-*.txt`, `results/threads-*`, `results/dense-*`, `results/pilot/` (harness smoke runs, excluded from analysis).
