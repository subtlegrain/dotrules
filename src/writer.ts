import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, readdirSync, rmdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { run } from "./detect.js";
import type { GenFile } from "./types.js";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

const readOr = (p: string): string | undefined => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

export interface Roots {
  root: string;
  home: string;
}

export const absPath = (f: Pick<GenFile, "path" | "base">, r: Roots) => join(f.base === "home" ? r.home : r.root, ...f.path.split("/"));

// ---------- merging ----------

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Deep merge: objects recurse, arrays union, a scalar added to an array is prepended.
 * When an existing scalar would change, `onChange` is called (the caller treats that as a conflict).
 */
export function mergeJson(base: unknown, inc: unknown, onChange: () => void = () => {}): unknown {
  if (isObj(base) && isObj(inc)) {
    const out: Json = { ...base };
    for (const [k, v] of Object.entries(inc)) out[k] = k in base ? mergeJson(base[k], v, onChange) : v;
    return out;
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (Array.isArray(base) && Array.isArray(inc)) return [...base, ...inc.filter((x) => !base.some((b) => same(b, x)))];
  if (Array.isArray(base) && !isObj(inc)) return base.some((b) => same(b, inc)) ? base : [inc, ...base];
  if (base !== undefined && !same(base, inc)) onChange();
  return inc;
}

export function mergeLines(existing: string, incoming: string): string {
  const have = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const add = incoming.split(/\r?\n/).filter((l) => l.trim() && !have.has(l.trim()));
  if (!add.length) return existing;
  const sepNl = existing.length && !existing.endsWith("\n") ? "\n" : "";
  return `${existing}${sepNl}${add.join("\n")}\n`;
}

// ---------- planning ----------

export type Status = "create" | "same" | "conflict" | "merge" | "invalid";

export interface PlanItem {
  file: GenFile;
  abs: string;
  status: Status;
  existing?: string;
  /** Final bytes that would be written. */
  next: string;
  reason?: string;
}

export function planFile(file: GenFile, roots: Roots): PlanItem {
  const abs = absPath(file, roots);
  const existing = readOr(abs);
  if (existing === undefined) return { file, abs, status: "create", next: file.content };
  if (file.kind === "json") {
    let parsed: unknown;
    try {
      parsed = existing.trim() ? JSON.parse(existing) : {};
    } catch {
      return { file, abs, status: "invalid", existing, next: existing, reason: "existing file is not valid JSON; left untouched" };
    }
    let changesYours = false;
    const merged = mergeJson(parsed, JSON.parse(file.content), () => (changesYours = true));
    if (JSON.stringify(merged) === JSON.stringify(parsed)) return { file, abs, status: "same", existing, next: existing };
    // Adding keys is a safe merge; changing one of your values is a conflict (asked, or skipped under --yes).
    return { file, abs, status: changesYours ? "conflict" : "merge", existing, next: `${JSON.stringify(merged, null, 2)}\n` };
  }
  if (file.kind === "lines") {
    const next = mergeLines(existing, file.content);
    return { file, abs, status: next === existing ? "same" : "merge", existing, next };
  }
  return { file, abs, status: existing === file.content ? "same" : "conflict", existing, next: file.content };
}

export const planAll = (files: GenFile[], roots: Roots) => files.map((f) => planFile(f, roots));

// ---------- diff (tiny LCS line diff, enough for previews) ----------

export function lineDiff(a: string, b: string, context = 2): string[] {
  const x = a.split("\n");
  const y = b.split("\n");
  const n = x.length;
  const m = y.length;
  if (n * m > 4_000_000) return ["(files too large to diff)"];
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) (ops.push(`  ${x[i]}`), i++, j++);
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) ops.push(`+ ${y[j++]}`);
    else ops.push(`- ${x[i++]}`);
  }
  // Keep only changed lines plus a little context.
  const keep = ops.map((o, k) => ops.slice(Math.max(0, k - context), k + context + 1).some((p) => p[0] !== " "));
  const out: string[] = [];
  ops.forEach((o, k) => {
    if (keep[k]) out.push(o);
    else if (out.length && out[out.length - 1] !== "  …") out.push("  …");
  });
  return out;
}

// ---------- .git/info/exclude ----------

export const EXCLUDE_HEADER = "# agentrules (local-only AI files)";

/** Pure: add missing patterns under one header. Idempotent. */
export function addExcludeLines(content: string, patterns: string[]): { content: string; added: string[] } {
  const have = new Set(content.split(/\r?\n/).map((l) => l.trim()));
  const added = [...new Set(patterns)].filter((p) => !have.has(p));
  if (!added.length) return { content, added };
  let out = content;
  if (out.length && !out.endsWith("\n")) out += "\n";
  if (!have.has(EXCLUDE_HEADER)) out += `${EXCLUDE_HEADER}\n`;
  out += `${added.join("\n")}\n`;
  return { content: out, added };
}

export function removeExcludeLines(content: string, lines: string[]): string {
  const drop = new Set(lines);
  const kept = content.split("\n").filter((l) => !drop.has(l.trim()));
  // Drop our header if nothing follows it any more.
  const idx = kept.indexOf(EXCLUDE_HEADER);
  if (idx >= 0 && kept.slice(idx + 1).every((l) => !l.trim() || l.startsWith("#"))) kept.splice(idx, 1);
  return kept.join("\n");
}

export function updateExcludeFile(excludePath: string, patterns: string[]): string[] {
  const { content, added } = addExcludeLines(readOr(excludePath) ?? "", patterns);
  if (added.length) {
    mkdirSync(dirname(excludePath), { recursive: true });
    writeFileSync(excludePath, content);
  }
  return added;
}

// ---------- manifest (for undo) ----------

export interface ManifestEntry {
  path: string;
  action: "created" | "replaced" | "removed";
  backup?: string;
  hash?: string;
}

export interface Manifest {
  version: 1;
  createdAt: string;
  entries: ManifestEntry[];
  createdDirs: string[];
  exclude?: { path: string; lines: string[] };
}

/** Inside .git/ when possible (never shows in git status), else under the home dir. */
export function manifestPath(root: string, home: string, global: boolean): string {
  if (!global) {
    const r = run("git", ["rev-parse", "--git-path", "agentrules/last-run.json"], root);
    if (r.ok) return resolve(root, r.out.split("\n")[0]);
  }
  return join(home, ".agentrules", "runs", `${global ? "global" : sha(root)}.json`);
}

/** All recorded runs, oldest first (undo pops the newest). */
export function readRuns(p: string): Manifest[] {
  const raw = readOr(p);
  if (!raw) return [];
  try {
    const j = JSON.parse(raw);
    return Array.isArray(j?.runs) ? j.runs : [];
  } catch {
    return [];
  }
}

export const readManifest = (p: string): Manifest | undefined => readRuns(p).at(-1);

function writeRuns(p: string, runs: Manifest[]): void {
  if (!runs.length) return void rmSync(p, { force: true });
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify({ runs: runs.slice(-20) }, null, 2)}\n`);
}

// ---------- applying ----------

export type Decision = "write" | "skip";

export interface ApplyResult {
  written: { item: PlanItem; backup?: string }[];
  skipped: PlanItem[];
  unchanged: PlanItem[];
  invalid: PlanItem[];
  excluded: string[];
  manifest?: string;
}

export function backupName(abs: string): string {
  let b = `${abs}.bak`;
  for (let i = 1; existsSync(b); i++) b = `${abs}.bak${i}`;
  return b;
}

function mkdirTracked(dir: string, created: string[]): void {
  const missing: string[] = [];
  for (let d = dir; !existsSync(d); d = dirname(d)) missing.unshift(d);
  for (const d of missing) {
    mkdirSync(d);
    created.push(d);
  }
}

/**
 * Write planned files. `decide` is only consulted for conflicts (existing file with different text).
 * Merges (JSON keys / ignore lines) keep everything already there, and still get a .bak first.
 */
export async function applyPlan(
  items: PlanItem[],
  opts: Roots & {
    decide: (item: PlanItem) => Promise<Decision>;
    excludePath?: string;
    manifestFile?: string;
    /** Path of the project root relative to the git root ("" at the top), so anchored patterns hit the right files. */
    excludePrefix?: string;
    /** More patterns for .git/info/exclude (e.g. /.env in stealth mode). */
    extraExcludes?: string[];
    /** Extra actions already taken (e.g. legacy files moved aside by adopt). */
    extraEntries?: ManifestEntry[];
  },
): Promise<ApplyResult> {
  const res: ApplyResult = { written: [], skipped: [], unchanged: [], invalid: [], excluded: [] };
  const manifest: Manifest = { version: 1, createdAt: new Date().toISOString(), entries: [...(opts.extraEntries ?? [])], createdDirs: [] };

  for (const item of items) {
    if (item.status === "same") {
      res.unchanged.push(item);
      continue;
    }
    if (item.status === "invalid") {
      res.invalid.push(item);
      continue;
    }
    if (item.status === "conflict" && (await opts.decide(item)) === "skip") {
      res.skipped.push(item);
      continue;
    }
    mkdirTracked(dirname(item.abs), manifest.createdDirs);
    let backup: string | undefined;
    if (item.existing !== undefined) {
      backup = backupName(item.abs);
      writeFileSync(backup, item.existing);
    }
    writeFileSync(item.abs, item.next);
    manifest.entries.push({ path: item.abs, action: backup ? "replaced" : "created", backup, hash: sha(item.next) });
    res.written.push({ item, backup });
  }

  // Exclude patterns for every file we manage locally (even unchanged ones), plus every backup we made
  // (safety copies should never show up in git status or get committed).
  if (opts.excludePath) {
    const patterns = [...items.filter((i) => i.file.exclude && i.file.base === "project").map((i) => i.file.exclude!), ...(opts.extraExcludes ?? [])];
    for (const e of manifest.entries)
      if (e.backup && e.backup.startsWith(opts.root + sep)) patterns.push(`/${relative(opts.root, e.backup).split(sep).join("/")}`);
    const pre = opts.excludePrefix ? `/${opts.excludePrefix.split(sep).join("/").replace(/\/$/, "")}` : "";
    res.excluded = updateExcludeFile(opts.excludePath, patterns.map((x) => (x.startsWith("/") ? `${pre}${x}` : x)));
    if (res.excluded.length) manifest.exclude = { path: opts.excludePath, lines: res.excluded };
  }

  if (opts.manifestFile && (manifest.entries.length || manifest.exclude)) {
    writeRuns(opts.manifestFile, [...readRuns(opts.manifestFile), manifest]);
    res.manifest = opts.manifestFile;
  }
  return res;
}

/** Record extra actions (e.g. adopt removing legacy files) into an existing manifest. */
export function removeWithBackup(abs: string): ManifestEntry {
  const backup = backupName(abs);
  renameSync(abs, backup);
  return { path: abs, action: "removed", backup };
}

// ---------- undo ----------

export interface UndoResult {
  reverted: string[];
  kept: string[];
}

/** Revert the newest recorded run. Files changed since are left alone. */
export function undo(manifestFile: string): UndoResult | undefined {
  const runs = readRuns(manifestFile);
  const m = runs.pop();
  if (!m) return undefined;
  const res: UndoResult = { reverted: [], kept: [] };
  for (const e of [...m.entries].reverse()) {
    const current = readOr(e.path);
    if (e.action === "removed") {
      if (e.backup && existsSync(e.backup) && current === undefined) {
        renameSync(e.backup, e.path);
        res.reverted.push(e.path);
      } else res.kept.push(e.path);
      continue;
    }
    // Only touch files that still contain exactly what we wrote.
    if (current === undefined || sha(current) !== e.hash) {
      res.kept.push(e.path);
      continue;
    }
    if (e.action === "created") rmSync(e.path);
    else if (e.backup && existsSync(e.backup)) renameSync(e.backup, e.path);
    else {
      res.kept.push(e.path);
      continue;
    }
    res.reverted.push(e.path);
  }
  for (const d of [...m.createdDirs].reverse()) {
    try {
      if (readdirSync(d).length === 0) rmdirSync(d);
    } catch {
      /* already gone */
    }
  }
  if (m.exclude) {
    const content = readOr(m.exclude.path);
    if (content !== undefined) writeFileSync(m.exclude.path, removeExcludeLines(content, m.exclude.lines));
  }
  writeRuns(manifestFile, runs);
  return res;
}
