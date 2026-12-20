# Benchmark

Measures tsnode startup across **scenarios** and **project sizes**. Built to isolate where startup time goes — Node's floor, the hook-registration tax, resolution, and transform — rather than one blended number. Motivated by [#809](https://github.com/privatenumber/tsx/issues/809).

## Usage

```sh
pnpm benchmark                                   # all scenarios, current Node, 1000 modules
pnpm benchmark esm-ts --scale                    # per-module cost + fixed startup tax
pnpm --silent benchmark --json > results.json    # raw per-run data
```

Positional arguments select scenarios (default: all).

For `--json`, use `pnpm --silent` so pnpm's script banner stays out of stdout and the redirected file is valid JSON (progress still goes to stderr).

## Scenarios

| Scenario | Default | Runs via | Isolates |
| --- | --- | --- | --- |
| `node-baseline` | ✅ | `node` | Absolute startup floor |
| `hooks-passthrough` | ✅ | tsnode CLI | Hook registration + pass-through resolve/load, **zero transforms** |
| `esm-ts` | ✅ | tsnode CLI | Transform + resolution hot path (`--specifier` applies) |
| `native-ts` | ✅ | `node` | Node's native type stripping — reference floor |

Additional opt-in scenarios cover non-erasable syntax fallback (`esm-ts-enum`, `esm-ts-namespace`, `esm-ts-decorator`, `esm-ts-params`), a mixed mostly-erasable tree with sparse fallback modules (`esm-ts-mixed-decorator`), and fork-required CLI startup (`cli-test`).

The default `esm-ts` tree intentionally shares identical leaf sources. Use `esm-ts-unique` for a distinct type declaration in every file, `esm-ts-jsdoc` for the same graph with `@internal` comments, and `esm-ts-mixed-js` for plain JavaScript leaves imported by TypeScript. `native-ts-cached` runs the unique tree with explicit `.ts` imports and an isolated Node compile cache, retained even with `--cold`.

```sh
pnpm benchmark esm-ts-unique native-ts-cached --modules 1000
pnpm benchmark esm-ts-jsdoc esm-ts-params esm-ts-mixed-js --compare tsx --modules 300 --cold
pnpm benchmark esm-ts-unique --modules 2500 --runs 5   # exceed the per-process publication limit
```

For an unchanged multi-runner baseline use `pnpm benchmark:compare`. Its complex fixture combines enums, namespaces and parameter properties, so use `esm-ts-params` separately to isolate constructor fallback. The first warm run after populating a new cache can include maintenance; use `--json` to distinguish it from later runs.

Running with no scenario names runs the **default set**. All tsnode scenarios run through the **tsnode CLI** (not `--import`) for consistency with real usage; ordinary CLI invocations run in-process (no extra Node spawn), so these rows reflect the same startup path users get from `tsnode file.ts`.

### Why this default set

Chosen from a full sweep. The four defaults cover distinct, high-signal axes with no redundancy:

- `node-baseline` and `native-ts` are the Node floors needed to interpret the rest (native-ts also exposes tsnode's transform surface as the gap above it).
- `hooks-passthrough` uniquely isolates synchronous in-thread hook registration and dispatch (zero transforms, no loader worker).
- `esm-ts` carries the transform + resolution signal (and reproduces #809).

The default set remains focused on high-signal startup and transform behavior.

## Flags

| Flag | Description | Default |
| --- | --- | --- |
| `-m, --modules` | Module count (ignored with `--scale`) | `1000` |
| `-s, --specifier` | `esm-ts` import style: `ts`, `js`, `extensionless` | `ts` |
| `-r, --runs` | Timed runs per cell | `5` |
| `--cold` | Clear each runner's sandboxed transform cache before every run | `false` |
| `--scale` | Sweep module counts 10/100/300/1000; report per-module cost + fixed tax | `false` |
| `--json` | Emit raw per-run results as JSON (stdout) | `false` |

Progress goes to stderr; result tables / JSON to stdout.

## Metrics

- **wall** — parent-measured spawn→exit; the headline, reported as mean ± stdev and **min**. Prefer min when comparing: run-to-run CV was ~6% median in the sweep, and min is the more stable statistic for startup timing.
- **rss** (`--json` only) — child peak RSS sampled at exit. Linux uses `/proc/self/status` `VmHWM`; other platforms use `resourceUsage().maxRSS`. Separate descendants, including esbuild's service process, are excluded.
- **load / eval split** (`--json` only) — each module timestamps its first evaluation; since ESM evaluates post-order, the earliest ≈ "graph loaded/transformed" and the entry's last ≈ "graph evaluated". Eval was a negligible share on synthetic trees, so it's recorded in JSON but kept out of the table.

JSON `maxRssKb` is the instrumented child's exit-time peak RSS in KiB, not the parent benchmark's allocations. On Linux, `/proc` avoids inherited parent high-water RSS across fork/exec. If `/proc` cannot be read, the reporter falls back to `resourceUsage().maxRSS`, which can retain that bias. Graph evaluation timestamps are captured before exit, independently of this memory sample. Any mitata allocation statistics describe the parent benchmark process, not child peak RSS. `pnpm benchmark:memory` only prints a profiling guide and does not collect a profile.

For child RSS measurements use the JSON harness, or GNU `/usr/bin/time -v` on Linux for a real workload:

```sh
pnpm --silent benchmark esm-ts --modules 1000 --runs 5 --json > results.json
/usr/bin/time -v node dist/cli.js ./fixture.ts
```

Bash's built-in `time` and `TIMEFORMAT` do not support a `%M` peak-memory field. macOS uses `/usr/bin/time -l`, with different output and units. Keep Node version, workload, source-map settings, and cache state consistent when comparing RSS.

## Reproducibility

Runner caches are isolated under a disposable temporary directory and reset before each cell's warmup to avoid stale-file and cross-runner skew. Cold runs clear that sandbox before every measurement while preserving Node's compile cache.

## Callback allocation workloads

```sh
pnpm exec node --import ./tests/utils/source-resolve-hook.ts tests/benchmarks/callbacks.ts
```

This focused suite measures IPC framing/completion, initialization of 100 TypeScript 7 exact path aliases, package exports resolution, and warm default/custom transforms directly against the source. The IPC socket retains write callbacks until each 128-frame batch completes; it does not perform network I/O or measure OS socket throughput. Socket ref/unref are stubbed because an unconnected socket otherwise accumulates connect listeners.

Mitata's allocation statistics apply to these in-process workloads, not child-process peak RSS. Shared callbacks can reduce allocation without materially changing elapsed time; use the startup harness above to check end-to-end effects. Compare runs on the same Node version without concurrent benchmarks.

## Hoisted versus inline helpers

`pnpm benchmark:hooks` exercises direct TypeScript resolution, JavaScript resolution, namespaced resolution, and load hooks. Use these workloads when changing helper boundaries in the loader or resolver, then check startup time and child RSS with the main harness. Small helpers may already be inlined by V8; removing a helper or a temporary tuple is not inherently faster. Confirm small differences with repeated, interleaved before/after measurements.
