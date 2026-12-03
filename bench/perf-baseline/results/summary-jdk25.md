# Performance baseline on JDK 25 (CM-122)

- JVM: OpenJDK 25.0.5.1+2-LTS (Temurin), backend from branch feat/CM-122-upgrade-backend-jdk (commit cdf3a9a), Spring Boot 4.2.0.
- Stack: E2eApplication --preview (Testcontainers mongo:7 + redis:7), loopback only, run 2026-12-03 on the same machine as summary.md.
- Series a, d and b, 3 interleaved reps each; values are median (min-max). Raw data is not committed (about 14 MB); it is kept locally in `bench/perf-baseline-jdk25/results/`.
- The JDK 17 baseline stays in summary.md; per design.md D-2 these numbers are the new baseline, not a pass/fail comparison.

| config | users | room | msg/s/user | sent msg/s | delivered/s | missing | dupes | errors | p50 ms | p95 ms | p99 ms | runs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A-u10 | 10 | 10 | 1 | 10.0 | 100 | 0 | 0 | 0 | 17 (16-18) | 27 (26-30) | 33 (32-38) | 3 |
| A-u25 | 25 | 10 | 1 | 25.0 | 225 | 0 | 0 | 0 | 15 (14-16) | 25 (24-27) | 30 (30-33) | 3 |
| A-u50 | 50 | 10 | 1 | 50.0 | 500 | 0 | 0 | 0 | 20 (17-20) | 41 (35-48) | 53 (50-73) | 3 |
| A-u100 | 100 | 10 | 1 | 100.0 | 1000 | 0 | 0 | 0 | 289 (151-303) | 395 (387-461) | 511 (428-536) | 3 |
| D1-u100-room2 | 100 | 2 | 1 | 100.0 | 200 | 0 | 0 | 0 | 53 (38-303) | 146 (93-472) | 190 (141-595) | 3 |
| D2-u100-rate0.5 | 100 | 10 | 0.50 | 50.0 | 500 | 0 | 0 | 0 | 19 (17-22) | 55 (35-60) | 93 (48-98) | 3 |
| D3-u50-rate2 | 50 | 10 | 2 | 100.0 | 1000 | 0 | 0 | 0 | 96 (43-101) | 219 (147-273) | 254 (182-334) | 3 |

| config | users | ops/s (churn) | storm: all CONNECTED ms | CONNECTED p50 / p95 / p99 ms | online-event propagation p50 / p95 / p99 ms | users with exactly 1 online + 1 offline | dup | missing | runs |
|---|---|---|---|---|---|---|---|---|---|
| B-storm-u50 | 50 | - | 103 (100-112) | 67 (65-71) / 95 (94-104) / 98 (97-107) | 30 (26-30) / 43 (38-48) / 44 (39-48) | 150/150 | 0 | 0 | 3 |
| B-storm-u100 | 100 | - | 197 (162-230) | 122 (99-143) / 178 (149-213) / 186 (155-220) | 76 (70-86) / 99 (89-116) / 99 (90-118) | 300/300 | 0 | 0 | 3 |
| B-storm-u200 | 200 | - | 476 (438-496) | 258 (216-274) / 445 (412-458) / 458 (428-471) | 103 (98-103) / 210 (205-212) / 213 (207-215) | 600/600 | 0 | 0 | 3 |
| B-storm-u400 | 400 | - | 1171 (1131-1329) | 649 (577-739) / 1064 (1023-1247) / 1148 (1110-1301) | 23 (23-27) / 559 (557-731) / 642 (642-783) | 1200/1200 | 0 | 0 | 3 |
| B-churn-u25 | 25 | 69 (69-69) | - | 10 (9-14) / 17 (15-21) / 20 (16-24) | 5 (5-6) / 7 (6-9) / 8 (7-9) | 75/75 | 0 | 0 | 3 |
| B-churn-u50 | 50 | 135 (135-137) | - | 29 (21-33) / 46 (39-47) / 50 (45-55) | 6 (6-6) / 9 (8-10) / 11 (11-16) | 150/150 | 0 | 0 | 3 |
| B-churn-u100 | 100 | 260 (248-260) | - | 59 (57-92) / 101 (99-124) / 126 (117-136) | 12 (9-16) / 29 (22-63) / 37 (25-69) | 300/300 | 0 | 0 | 3 |
