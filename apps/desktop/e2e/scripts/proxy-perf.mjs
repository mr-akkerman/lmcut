// Proxy build-time benchmark. LOCAL-ONLY, beside playback-perf.mjs: it drives
// the real app and its real derivative-job queue, so what it times is what an
// editor waits for after an import — the queue's ordering and the threads
// each job gets included, not one ffmpeg command in isolation.
//
// Per fixture, one app launch over a throwaway user-data dir:
//   - single: import the fixture alone; time from the import call to the quick
//     proxy landing, and to the full (export) proxy landing for a `proxied`
//     or `native-sw` route.
//   - batch:  `--batch` imports every listed fixture at once, as a drag of
//     several clips does, and times each one the same way.
// Times are wall seconds; `×realtime` is media seconds per wall second, so 1
// means the proxy of a one-minute clip takes a minute.
//
// Run (from apps/desktop/e2e), after `npm run build:e2e` and
// `npm run bench:decode:fixtures`:
//   npm run bench:proxy -- --fixture hevc10-2160p60,xavc-2160p25 [--batch] [--timeout-s 1800]
//
// Exit codes: 0 every fixture was measured, 2 the run was invalid (no build,
// no hook, no fixture, the app failed, a proxy job failed). Never non-zero
// because a proxy was slow.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { BENCH_MATRIX, benchFixturePath } from "./gen-decode-bench-fixtures.mjs";
import { electronBinPath } from "../lib/electron-bin.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, "../..");
const MAIN = path.join(DESKTOP, "out", "main", "index.js");
const RESULTS_DIR = path.join(DESKTOP, "e2e", "bench-results");
const ELECTRON_EXE = electronBinPath();

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const FIXTURES = arg("fixture", "hevc10-2160p60,h264-2160p60,xavc-2160p25").split(",");
const BATCH = argv.includes("--batch");
const TIMEOUT_S = Number(arg("timeout-s", "1800"));
if (!Number.isFinite(TIMEOUT_S) || TIMEOUT_S <= 0) {
  console.error("[proxy-perf] --timeout-s must be a positive number of seconds.");
  process.exit(2);
}
const TAG = arg("tag", "") ? `-${arg("tag", "")}` : "";

const log = (m) => console.log(`[proxy-perf] ${m}`);
class InvalidRun extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/// The routes that build a full (export) proxy after the quick one.
const BUILDS_FULL = new Set(["proxied", "native-sw"]);
const PROXY_JOBS = new Set(["quick_proxy", "proxy"]);
/// Still waiting on a proxy this route builds.
const isPending = (r) => !r.jobError && (r.route === null
  || (r.route !== "bypass" && r.quickS === null)
  || (BUILDS_FULL.has(r.route) && r.fullS === null));

if (!fs.existsSync(MAIN)) {
  console.error("[proxy-perf] no built app at apps/desktop/out — run `npm run build:e2e` first.");
  process.exit(2);
}
const rows = FIXTURES.map((name) => {
  const row = BENCH_MATRIX.find((r) => r.name === name);
  if (!row) {
    console.error(`[proxy-perf] unknown fixture ${name} — add it to BENCH_MATRIX.`);
    process.exit(2);
  }
  const file = benchFixturePath(name);
  if (!fs.existsSync(file)) {
    console.error(`[proxy-perf] missing fixture ${name} at ${file} — run \`npm run bench:decode:fixtures\`.`);
    process.exit(2);
  }
  return { ...row, file };
});

const { _electron: electron } = await import("@playwright/test");

/// One launch, `group` imported together; returns one result per fixture.
async function runGroup(group) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "lmcut-proxyperf-"));
  const projectParent = fs.mkdtempSync(path.join(os.tmpdir(), "lmcut-proxyperf-proj-"));
  const app = await electron.launch({
    executablePath: fs.existsSync(ELECTRON_EXE) ? ELECTRON_EXE : undefined,
    args: [`--user-data-dir=${userData}`, MAIN],
    env: { ...process.env, LMCUT_SUPPRESS_ELEVATION_NOTICE: "1", LMCUT_SUPPRESS_TOUR: "1" },
  });
  try {
    const page = await app.firstWindow({ timeout: 60_000 });
    await page.waitForLoadState("domcontentloaded");
    try {
      await page.waitForFunction(
        () => typeof window.__lmcutTest?.newProjectAndEnter === "function"
          && typeof window.__lmcutTest?.mediaById === "function",
        undefined, { timeout: 30_000 },
      );
    } catch {
      throw new InvalidRun("__lmcutTest hooks absent — rebuild with `npm run build:e2e`.");
    }
    const first = group[0];
    await page.evaluate(
      (o) => window.__lmcutTest.newProjectAndEnter(o),
      { parentFolder: projectParent, name: `proxyperf-${group.map((g) => g.name).join("+")}`,
        canvas: { width: first.width, height: first.height, fpsNum: first.fps ?? 30, fpsDen: 1 } },
    );
    await page.waitForSelector('[data-testid="timeline-ruler"]', { timeout: 60_000 });
    // The import hook is installed after the editor mounts, not with the ruler.
    await page.waitForFunction(
      () => typeof window.__lmcutTest?.importAndPlaceMedia === "function", undefined, { timeout: 30_000 });
    // A failed proxy job leaves its path null for good: record the failure so
    // the wait ends on it instead of on the timeout.
    await page.evaluate((kinds) => {
      window.__proxyPerfErrors = [];
      window.api.on("media:job_error", (e) => {
        if (kinds.includes(e?.kind)) window.__proxyPerfErrors.push({ mediaId: e.media_id, kind: e.kind, error: String(e.error ?? "") });
      });
    }, [...PROXY_JOBS]);

    const t0 = Date.now();
    // Every import goes in before the first is awaited, as one drag of several
    // files does: the queue sees them together.
    const placed = await page.evaluate(async (files) => {
      const out = await Promise.allSettled(files.map((f, i) =>
        window.__lmcutTest.importAndPlaceMedia({ mediaAbsPath: f, tStartUs: i * 120_000_000 })));
      return out.map((r) => (r.status === "fulfilled" ? { ok: true, mediaId: r.value.mediaId } : { ok: false, error: String(r.reason) }));
    }, group.map((g) => g.file));
    const importedS = (Date.now() - t0) / 1000;
    for (const [i, p] of placed.entries())
      if (!p.ok) throw new InvalidRun(`import of ${group[i].name} failed: ${p.error}`);

    const results = group.map((g, i) => ({ fixture: g.name, mediaId: placed[i].mediaId, mediaS: g.durationUs / 1e6,
      route: null, quickS: null, fullS: null, jobError: null }));
    const deadline = t0 + TIMEOUT_S * 1000;
    for (;;) {
      const { routes, errors } = await page.evaluate(
        (ids) => ({ routes: ids.map((id) => window.__lmcutTest.mediaById(id)?.decode_route ?? null),
          errors: window.__proxyPerfErrors }),
        results.map((r) => r.mediaId),
      );
      const now = (Date.now() - t0) / 1000;
      for (const [i, route] of routes.entries()) {
        const r = results[i];
        const failed = errors.find((e) => e.mediaId === r.mediaId);
        if (failed && !r.jobError) r.jobError = `${failed.kind}: ${failed.error}`;
        if (!route) continue;
        r.route = route.route;
        if (r.quickS === null && route.quick_proxy) r.quickS = now;
        if (r.fullS === null && route.full_proxy) r.fullS = now;
      }
      if (!results.some(isPending)) break;
      if (Date.now() > deadline) {
        for (const r of results) r.timedOut = isPending(r);
        break;
      }
      await sleep(500);
    }
    return results.map((r) => ({ ...r, importedS,
      quickXRealtime: r.quickS ? r.mediaS / r.quickS : null,
      fullXRealtime: r.fullS ? r.mediaS / r.fullS : null }));
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(projectParent, { recursive: true, force: true });
  }
}

const gitSha = (() => { try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: DESKTOP }).toString().trim(); } catch { return "nogit"; } })();
const report = {
  env: { date: new Date().toISOString(), gitSha, platform: `${process.platform} ${process.arch}`,
    cpus: `${os.cpus().length} × ${os.cpus()[0]?.model ?? "?"}`, memGiB: Math.round(os.totalmem() / 2 ** 30) },
  config: { batch: BATCH, timeoutS: TIMEOUT_S },
  results: [],
};
fs.mkdirSync(RESULTS_DIR, { recursive: true });
const outFile = path.join(RESULTS_DIR, `proxy-perf-${report.env.date.slice(0, 10)}-${gitSha}${TAG}.json`);

let invalid = false;
for (const group of BATCH ? [rows] : rows.map((r) => [r])) {
  log(`${BATCH ? "batch" : "single"}: ${group.map((g) => g.name).join(", ")} …`);
  try {
    for (const r of await runGroup(group)) {
      report.results.push({ mode: BATCH ? "batch" : "single", ...r });
      invalid ||= Boolean(r.jobError);
    }
  } catch (e) {
    // Any throw leaves the group unmeasured.
    invalid = true;
    report.results.push({ mode: BATCH ? "batch" : "single", fixtures: group.map((g) => g.name), error: String(e?.message ?? e) });
  }
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
}

const f = (x, d = 1) => (x === null || x === undefined ? "—" : x.toFixed(d));
console.log(`\n| mode | fixture | route | quick proxy, s | ×realtime | full proxy, s | ×realtime |`);
console.log(`|---|---|---|---|---|---|---|`);
for (const r of report.results) {
  if (r.error) { console.log(`| ${r.mode} | ${r.fixtures.join(", ")} | error: ${r.error} |||||`); continue; }
  console.log(`| ${r.mode} | ${r.fixture} | ${r.route ?? "—"} | ${f(r.quickS)} | ${f(r.quickXRealtime, 2)} | ${f(r.fullS)} | ${f(r.fullXRealtime, 2)} |${r.timedOut ? " timed out" : ""}${r.jobError ? ` failed: ${r.jobError}` : ""}`);
}
log(`report: ${outFile}`);
process.exit(invalid ? 2 : 0);
