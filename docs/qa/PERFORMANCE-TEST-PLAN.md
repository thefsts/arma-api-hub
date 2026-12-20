# Performance and Capacity Test Plan — ARMA API Hub

Owner: **Chat 4 (QA / Security / Release Certification)**.

Status: **NOT EXECUTED**. This document is a plan. No capacity claim is made
from code inspection, and no capacity gate may be marked PASS until the bounded
plan below has been run against the approved DEVELOPMENT deployment and the
results recorded.

## 1. Constraints

- **DEVELOPMENT only.** Every test targets the approved non-production
  deployment `merry-mockingbird-631`. Production is never a target.
- **No production stress.** No test may generate load against production, a
  production-like environment, or any real vendor endpoint.
- **No real vendor charges.** Synthetic connector and vendor identifiers only;
  the cost path is exercised with synthetic subscriptions, never a real
  billable vendor.
- **Bounded.** Every test has an explicit concurrency ceiling, duration ceiling,
  and abort condition. Tests are sized to the DEVELOPMENT deployment's limits
  and must not be used to find the breaking point of shared infrastructure.
- **Synthetic data only.** Tenant ids are prefixed `SYNTH-`. No customer data.
- **Reversible.** Each test seeds its own synthetic partition and cleans up
  (revoke credential, suspend onboarding) at the end, or uses a dedicated
  synthetic partition that is safe to abandon.

## 2. Why this cannot be certified from inspection

Queue throughput, routing latency, worker recovery time, telemetry ingestion
rate, cost-event deduplication cost, and query performance are all properties of
the deployed system under load. They depend on the Convex deployment's
provisioning, the worker process's runtime, the network path to the Compliance
Core boundary, and the interaction between concurrent writers. None of these can
be established by reading the source. A green unit suite proves correctness of
the logic, not capacity.

## 3. Test dimensions

Each dimension is a separate, independently runnable bounded test. A dimension
is reported as a measured distribution (p50, p95, p99, max) plus the observed
error rate and any invariant violation, not as a single number.

### 3.1 Concurrent job reservations

- **Property:** under N concurrent `reserve` calls against a partition holding
  M jobs, each job is claimed by exactly one worker and no job is double-claimed.
- **Method:** enqueue M synthetic jobs, start N concurrent workers (N > M and
  N < M cases), count distinct claims and double-claims.
- **Invariant:** `double_claims == 0` at every N. This is a correctness
  invariant, not a throughput target — a double-claim is a defect regardless of
  latency.
- **Ceiling:** N ≤ 50, M ≤ 200, single run ≤ 60 s.

### 3.2 Queue throughput

- **Property:** sustained enqueue/reserve/ack rate over a bounded window.
- **Method:** enqueue a bounded batch, drain it with a fixed worker pool, record
  jobs/second and the tail latency of each stage.
- **Ceiling:** batch ≤ 500 jobs, window ≤ 120 s, abort if error rate > 1 %.

### 3.3 Routing latency

- **Property:** latency of the authenticated routing gate decision for an
  allowed and for a denied request.
- **Method:** issue a bounded sequence of signed gate requests against the
  synthetic onboarding; record the decision and latency for each; separately
  measure the deny path (tenant mismatch, environment mismatch, unauthorized).
- **Ceiling:** ≤ 200 requests per run, ≤ 60 s. Record p50/p95/p99 for allow and
  deny separately; the deny path must fail closed under load (no allow on error).

### 3.4 Worker recovery

- **Property:** time from a killed worker's lease expiry to another worker
  reclaiming and completing the job.
- **Method:** start a job, kill the worker mid-flight, measure the interval
  until a second worker reclaims and acks. Repeat a bounded number of times.
- **Invariant:** the job is never lost and never double-acked; the lease
  recovery bound is respected.
- **Ceiling:** ≤ 10 iterations, lease ≤ 60 s, total ≤ 300 s.

### 3.5 Telemetry ingestion

- **Property:** the telemetry path accepts a bounded burst without loss or
  unbounded growth, and rejects malformed/oversized records.
- **Method:** emit a bounded burst of synthetic telemetry records, verify the
  accepted count, the rejected count, and that no record is silently dropped.
- **Ceiling:** burst ≤ 500 records, ≤ 60 s.

### 3.6 Cost-event deduplication

- **Property:** duplicate cost events are deduplicated under concurrency and no
  duplicate cost is recorded; the dedup path stays correct at the tested rate.
- **Method:** emit the same synthetic idempotency key K times concurrently and
  distinct keys in parallel; assert exactly one cost event per key.
- **Invariant:** `cost_events_per_key == 1` under concurrency.
- **Ceiling:** keys ≤ 200, duplicates per key ≤ 10, ≤ 60 s.

### 3.7 Query performance

- **Property:** the read paths used by operators (queue size, list by status,
  onboarding lookup, credential list) stay within a bounded latency at a bounded
  row count.
- **Method:** seed a bounded synthetic partition, measure the read paths, record
  p50/p95/p99.
- **Ceiling:** rows ≤ 1000 per partition, ≤ 100 queries per path.

## 4. Harness approach

The bounded tests reuse the existing certification fixtures
(`tests/certification/helpers.ts`) and the live harness configuration loader
(`tests/certification/live/config.ts`) so that the same fail-closed rules apply:

- the config loader refuses any non-DEVELOPMENT environment, any unapproved
  Convex host, any production-looking Core host, and any non-synthetic tenant;
- the authorization gate (`API_HUB_LIVE_E2E_AUTHORIZED=true` and
  `API_HUB_ENV=development`) is required before any live run;
- evidence is written through the `EvidenceCollector` and redacted before it is
  persisted.

Each dimension is a separate test file under `tests/certification/perf/`,
skipped by default, and run only inside an authorized DEVELOPMENT window. The
dimensions are independent so a failure in one does not mask another.

## 5. Reporting

For each dimension record: the ceiling used, the measured distribution, the
error rate, any invariant violation (a violation is a defect, not a slow
result), the deployment name, the baseline SHA, and the run timestamp. A
dimension with an invariant violation is reported as **FAIL** regardless of
latency. A dimension that was not run is **NOT EXECUTED**.

## 6. What is explicitly out of scope

- Production load, production failover, and production capacity.
- Denial-of-service or adversarial load testing against shared infrastructure.
- Any test that would incur a real vendor charge.
- Any claim of capacity certification from code inspection alone.

## 7. Exit criteria for the performance gate

The performance gate may be marked **PASS** only when every dimension in §3 has
been executed within its ceiling against the approved DEVELOPMENT deployment,
every correctness invariant held, the error rate stayed within the stated bound,
and the measured distributions were recorded in the certification report. Until
then the gate remains **NOT EXECUTED**.
