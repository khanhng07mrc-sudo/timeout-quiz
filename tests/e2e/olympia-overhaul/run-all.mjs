import fs from "node:fs";
import path from "node:path";
import { execFileSync, execSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  WORKSPACE_DIR,
  hasBrowserExecutable,
  launchBrowser,
  sleep,
  validateTierCatalogCoverage,
} from "./lib/harness.mjs";
import * as tier1 from "./tier1-features.mjs";
import * as tier2 from "./tier2-boundaries.mjs";
import * as tier3 from "./tier3-combinations.mjs";
import * as tier4 from "./tier4-e2e-match.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TIER_MODULES = new Map([
  [1, { mod: tier1, label: "Tier 1: Feature Coverage (R1–R4)" }],
  [2, { mod: tier2, label: "Tier 2: Boundary & Corner Cases" }],
  [3, { mod: tier3, label: "Tier 3: Cross-Feature Pairwise Combinations" }],
  [4, { mod: tier4, label: "Tier 4: Real-World Scenarios & R4 Visual Proof" }],
]);

function parseArgs(argv) {
  const envUrl = process.env.OLYMPIA_E2E_BASE_URL
    ? process.env.OLYMPIA_E2E_BASE_URL.trim().replace(/\/$/, "")
    : null;
  const args = {
    tier: "1,2,3,4",
    url: envUrl || null,
    port: 3110,
    mode: "prod",
    headless: true,
    apiOnly: false,
    skipBrowser: false,
    strictGemini: false,
    dryRun: false,
    screenshotsDir: "scratch/e2e-olympia-overhaul",
    reportOut: null,
  };

  for (const raw of argv) {
    if (raw === "--dry-run" || raw === "--static-only") {
      args.dryRun = true;
    } else if (raw === "--api-only") {
      args.apiOnly = true;
      args.skipBrowser = true;
    } else if (raw === "--skip-browser") {
      args.skipBrowser = true;
    } else if (raw === "--strict-gemini") {
      args.strictGemini = true;
    } else if (raw.startsWith("--tier=")) {
      args.tier = raw.slice("--tier=".length).trim();
    } else if (raw.startsWith("--url=")) {
      args.url = raw.slice("--url=".length).trim().replace(/\/$/, "");
    } else if (raw.startsWith("--port=")) {
      const p = Number(raw.slice("--port=".length));
      if (Number.isFinite(p) && p > 0) args.port = p;
    } else if (raw.startsWith("--mode=")) {
      const m = raw.slice("--mode=".length).trim().toLowerCase();
      if (m === "prod" || m === "dev") args.mode = m;
    } else if (raw.startsWith("--headless=")) {
      const val = raw.slice("--headless=".length).trim().toLowerCase();
      args.headless = val !== "false" && val !== "0";
    } else if (raw.startsWith("--screenshots-dir=")) {
      args.screenshotsDir = raw.slice("--screenshots-dir=".length).trim();
    } else if (raw.startsWith("--report-out=")) {
      args.reportOut = raw.slice("--report-out=".length).trim();
    }
  }

  args.screenshotsDir = path.resolve(WORKSPACE_DIR, args.screenshotsDir);
  if (!args.reportOut) {
    args.reportOut = path.join(args.screenshotsDir, "report.json");
  } else {
    args.reportOut = path.resolve(WORKSPACE_DIR, args.reportOut);
  }
  return args;
}

function parseSelectedTiers(tierSpec) {
  if (!tierSpec || tierSpec === "all") return [1, 2, 3, 4];
  const nums = tierSpec
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => [1, 2, 3, 4].includes(n));
  return nums.length > 0 ? [...new Set(nums)] : [1, 2, 3, 4];
}

function collectMjsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMjsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      results.push(full);
    }
  }
  return results.sort();
}

async function checkHttp200(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return res.status === 200;
  } catch {
    return false;
  }
}

async function waitForHealthReady(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkHttp200(url)) return true;
    await sleep(300);
  }
  return false;
}

let serverProc = null;
let browser = null;

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      process.kill(-proc.pid, "SIGKILL");
    }
  } catch {
    try {
      proc.kill("SIGKILL");
    } catch {}
  }
}

async function cleanupAll() {
  if (browser) {
    const b = browser;
    browser = null;
    try {
      const proc = b.process?.();
      await Promise.race([b.close(), sleep(3000)]);
      if (proc && proc.pid) killProcessTree(proc);
    } catch {}
  }
  if (serverProc) {
    const p = serverProc;
    serverProc = null;
    killProcessTree(p);
  }
}

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, async () => {
    console.error(`\n[Signal ${sig}] Cleaning up browser and server...`);
    await cleanupAll();
    process.exit(1);
  });
}

function runDryRun(selectedTiers, args) {
  console.log("\n======================================================================");
  console.log("  OLYMPIA MODE OVERHAUL E2E — DRY-RUN / OFFLINE CONTRACT VERIFICATION");
  console.log("======================================================================");

  // 1. node --check on every .mjs file in tests/e2e/olympia-overhaul/
  const mjsFiles = collectMjsFiles(__dirname);
  for (const filePath of mjsFiles) {
    execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe" });
    console.log(`  [SYNTAX OK] ${path.relative(WORKSPACE_DIR, filePath)}`);
  }

  // 2. Verify Tier 1-4 catalog exports & F1-F15 coverage thresholds from TEST_INFRA.md
  const tierEntries = [1, 2, 3, 4].map((t) => ({ tier: t, mod: TIER_MODULES.get(t).mod }));
  const coverage = validateTierCatalogCoverage(tierEntries);
  if (!coverage.ok) {
    throw new Error(`Catalog coverage validation failed:\n  - ${coverage.errors.join("\n  - ")}`);
  }
  for (const t of [1, 2, 3, 4]) {
    console.log(`  [TIER ${t} OK] ${TIER_MODULES.get(t).label} — ${coverage.tierCounts[t]} cases`);
  }
  console.log(
    `  [COVERAGE OK] Features: ${coverage.coveredFeatures.join(", ")} | Reqs: ${coverage.coveredReqs.join(", ")}`
  );

  // 3. Check git diff -- AGENTS.md is clean
  const agentsDiff = execSync('git diff -- "AGENTS.md"', { cwd: WORKSPACE_DIR, encoding: "utf8" }).trim();
  if (agentsDiff.length > 0) {
    throw new Error(`AGENTS.md has uncommitted diffs:\n${agentsDiff}`);
  }
  console.log("  [PROTECTED OK] git diff -- AGENTS.md => 0 diffs");

  // 4. Run node --test on lib/helpers.test.mjs
  const helpersTestPath = path.join(__dirname, "lib", "helpers.test.mjs");
  console.log(`\n  [UNIT TEST] Running node --test ${path.relative(WORKSPACE_DIR, helpersTestPath)}...`);
  execFileSync(process.execPath, ["--test", helpersTestPath], {
    cwd: WORKSPACE_DIR,
    stdio: "inherit",
  });

  console.log("\n  [Environment Readiness]");
  console.log(`    server.js bundle : ${fs.existsSync(path.join(WORKSPACE_DIR, "server.js")) ? "PRESENT" : "NOT BUILT"}`);
  console.log(`    Selected tiers   : ${selectedTiers.join(",")}`);
  console.log(`    Screenshots dir  : ${args.screenshotsDir}`);
  console.log(`    Report out       : ${args.reportOut}`);
  console.log("======================================================================\n");
}

function printSummaryTable(results) {
  console.log("\n======================================================================");
  console.log("  OLYMPIA MODE OVERHAUL — E2E TEST SUITE SUMMARY");
  console.log("======================================================================");
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;

  for (const tierRes of results) {
    totalPassed += tierRes.passed;
    totalFailed += tierRes.failed;
    totalSkipped += tierRes.skipped;
    console.log(
      `\n[Tier ${tierRes.tier}] ${tierRes.name}  =>  PASSED: ${tierRes.passed} | FAILED: ${tierRes.failed} | SKIPPED: ${tierRes.skipped}`
    );
    console.log("----------------------------------------------------------------------");
    for (const c of tierRes.cases) {
      const badge = c.status === "passed" ? "PASS" : c.status === "failed" ? "FAIL" : "SKIP";
      const dur = `${String(c.durationMs).padStart(5)}ms`;
      console.log(`  [${badge}] ${c.id.padEnd(10)} ${dur}  ${c.name}`);
      if (c.status === "failed" && c.error) {
        console.log(`         ERROR: ${c.error.split("\n")[0]}`);
      }
    }
  }

  console.log("\n======================================================================");
  console.log(`  TOTAL: PASSED=${totalPassed} | FAILED=${totalFailed} | SKIPPED=${totalSkipped}`);
  console.log("======================================================================\n");
  return { totalPassed, totalFailed, totalSkipped };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const selectedTiers = parseSelectedTiers(args.tier);

  if (args.dryRun) {
    runDryRun(selectedTiers, args);
    process.exit(0);
  }

  const baseUrl = args.url || `http://127.0.0.1:${args.port}`;

  if (!args.url) {
    console.log(`[Runner] Starting ${args.mode} server on ${baseUrl}...`);
    if (args.mode === "dev") {
      const devEntry = path.join(WORKSPACE_DIR, "server.ts");
      if (!fs.existsSync(devEntry)) {
        throw new Error(`Dev server entrypoint missing: ${devEntry}`);
      }
      serverProc = spawn("npx", ["tsx", "server.ts"], {
        cwd: WORKSPACE_DIR,
        shell: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "development",
          PORT: String(args.port),
          HOSTNAME: "127.0.0.1",
          ALLOW_DEV_GRAPHICS: "true",
        },
      });
    } else {
      const serverJs = path.join(WORKSPACE_DIR, "server.js");
      if (!fs.existsSync(serverJs)) {
        throw new Error("Production bundle server.js not found. Run 'npm run build' first or pass --url=<baseUrl>.");
      }
      serverProc = spawn(process.execPath, ["--max-old-space-size=384", "server.js"], {
        cwd: WORKSPACE_DIR,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: String(args.port),
          HOSTNAME: "127.0.0.1",
          ALLOW_DEV_GRAPHICS: "true",
        },
      });
    }

    serverProc.stdout.on("data", (d) => {
      const s = d.toString().trim();
      if (s.includes("Ready") || s.includes("listening") || s.includes("started")) {
        console.log(`[Server] ${s}`);
      }
    });
    serverProc.stderr.on("data", (d) => {
      const s = d.toString().trim();
      if (s && !s.includes("ExperimentalWarning")) {
        console.warn(`[Server stderr] ${s.slice(0, 240)}`);
      }
    });

    const ready = await waitForHealthReady(`${baseUrl}/api/health`, 45000);
    if (!ready) {
      throw new Error(`Server at ${baseUrl}/api/health did not return HTTP 200 within 45s`);
    }
    console.log(`[Runner] Server ready at ${baseUrl}`);
  } else {
    console.log(`[Runner] Attaching to external server URL: ${baseUrl}`);
    const ready = await waitForHealthReady(`${baseUrl}/api/health`, 10000);
    if (!ready) {
      throw new Error(`External server at ${baseUrl}/api/health did not return HTTP 200`);
    }
  }

  let totals = { totalPassed: 0, totalFailed: 1, totalSkipped: 0 };
  try {
    if (!args.skipBrowser) {
      if (hasBrowserExecutable()) {
        browser = await launchBrowser({ headless: args.headless });
      } else {
        console.warn("[Runner] No Edge/Chrome executable found; browser-dependent cases will be skipped.");
      }
    } else {
      console.log("[Runner] Browser launch skipped (--api-only / --skip-browser).");
    }

    fs.mkdirSync(args.screenshotsDir, { recursive: true });
    const ctx = {
      browser,
      baseUrl,
      externalUrl: Boolean(args.url),
      mode: args.mode,
      headless: args.headless,
      apiOnly: args.apiOnly,
      skipBrowser: args.skipBrowser,
      strictGemini: args.strictGemini,
      screenshotsDir: args.screenshotsDir,
    };

    const results = [];
    for (const t of selectedTiers) {
      const entry = TIER_MODULES.get(t);
      console.log(`\n[Runner] Executing ${entry.label}...`);
      results.push(await entry.mod.runTier(ctx));
    }

    totals = printSummaryTable(results);

    fs.mkdirSync(path.dirname(args.reportOut), { recursive: true });
    fs.writeFileSync(
      args.reportOut,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          baseUrl,
          mode: args.mode,
          headless: args.headless,
          apiOnly: args.apiOnly,
          strictGemini: args.strictGemini,
          screenshotsDir: args.screenshotsDir,
          totals,
          tiers: results,
        },
        null,
        2
      ),
      "utf8"
    );
    console.log(`[Runner] JSON report written to ${args.reportOut}`);
  } finally {
    await cleanupAll();
  }

  process.exit(totals.totalFailed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("[Runner Fatal Error]", err);
  await cleanupAll();
  process.exit(1);
});
