import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import pc from "picocolors";
import type { AgentId } from "./types.js";
import { AGENT_LABELS } from "./types.js";

export interface LoadedFile {
  abs: string;
  display: string;
  lines: number;
  chars: number;
  tokens: number;
  mode: "always" | "conditional";
  note?: string;
  /** Display path of the file that imported this one. */
  via?: string;
  scope: "global" | "project";
}

export interface AgentContext {
  agent: AgentId;
  files: LoadedFile[];
  alwaysTokens: number;
  warnings: string[];
  /** Imports that point at files that don't exist. */
  brokenImports: { from: string; target: string }[];
}

/** Rough token estimate: ~4 characters per token for English/Markdown. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

const read = (p: string) => {
  try {
    return statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;
  } catch {
    return undefined;
  }
};

export function frontmatter(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

/** `@path/file.md` imports outside code fences and inline code. */
export function findImports(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const line = raw.replace(/`[^`]*`/g, "").replace(/<!--.*?-->/g, "");
    for (const m of line.matchAll(/(?:^|\s)@((?:~\/|\.{1,2}\/|\/)?[\w.\-/]+\.[A-Za-z0-9]+)(?=[\s,.;:)]|$)/g)) out.push(m[1].replace(/[.,;:]+$/, ""));
  }
  return out;
}

const listFiles = (dir: string, ext: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = join(dir, d.name);
      return d.isDirectory() ? listFiles(p, ext) : d.name.endsWith(ext) ? [p] : [];
    });
  } catch {
    return [];
  }
};

/** Directories from `top` down to `bottom` (inclusive). If bottom isn't under top, just [bottom]. */
function chain(top: string, bottom: string): string[] {
  const rel = relative(top, bottom);
  if (rel.startsWith("..") || resolve(top) === resolve(bottom)) return [bottom];
  const parts = rel.split(sep);
  return [top, ...parts.map((_, i) => join(top, ...parts.slice(0, i + 1)))];
}

/** Every ancestor of `dir`, top-down (filesystem root first). */
function ancestors(dir: string): string[] {
  const out: string[] = [];
  for (let d = resolve(dir); ; d = dirname(d)) {
    out.unshift(d);
    if (dirname(d) === d) break;
  }
  return out;
}

const CLAUDE_FILES = ["CLAUDE.md", join(".claude", "CLAUDE.md"), "CLAUDE.local.md"];
const NATIVE = "read natively";

export interface XrayOptions {
  root: string;
  home: string;
  gitRoot?: string;
}

export function xray(o: XrayOptions): AgentContext[] {
  const display = (abs: string) => {
    // Project paths first: the project usually lives inside the home folder.
    if (abs.startsWith(resolve(o.root) + sep)) return relative(o.root, abs).split(sep).join("/");
    if (abs.startsWith(o.home + sep)) return `~/${relative(o.home, abs).split(sep).join("/")}`;
    return abs;
  };
  const scopeOf = (abs: string): "global" | "project" => (abs.startsWith(resolve(o.root) + sep) ? "project" : "global");

  const make = (agent: AgentId): AgentContext => ({ agent, files: [], alwaysTokens: 0, warnings: [], brokenImports: [] });
  const seen = new Map<AgentId, Set<string>>();

  function add(ctx: AgentContext, abs: string, mode: LoadedFile["mode"], extra: Partial<LoadedFile> = {}, followImports = false, depth = 0): string | undefined {
    const set = seen.get(ctx.agent) ?? new Set<string>();
    seen.set(ctx.agent, set);
    if (set.has(abs)) return undefined;
    const text = read(abs);
    if (text === undefined) return undefined;
    set.add(abs);
    const lines = text.split(/\r?\n/).length - (text.endsWith("\n") ? 1 : 0);
    ctx.files.push({ abs, display: display(abs), lines, chars: text.length, tokens: estimateTokens(text.length), mode, scope: scopeOf(abs), ...extra });
    if (followImports && depth < 5) {
      for (const t of findImports(text)) {
        const target = t.startsWith("~/") ? join(o.home, t.slice(2)) : resolve(dirname(abs), t);
        if (!existsSync(target)) ctx.brokenImports.push({ from: display(abs), target: t });
        else add(ctx, target, mode, { via: display(abs) }, true, depth + 1);
      }
    }
    return text;
  }

  const projectTop = o.gitRoot ?? o.root;
  const dirs = chain(projectTop, o.root);

  // Claude Code: global, then every ancestor dir (CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md), then .claude/rules.
  const claude = make("claude");
  add(claude, join(o.home, ".claude", "CLAUDE.md"), "always", {}, true);
  for (const d of ancestors(o.root)) {
    if (d === o.home) continue; // ~/CLAUDE.md is unusual; ~/.claude/CLAUDE.md already counted
    for (const f of CLAUDE_FILES) add(claude, join(d, f), "always", {}, true);
  }
  // Claude Code (v2.1.277+) reads AGENTS.md natively, but only when the repo has no CLAUDE.md of its own.
  const repoHasClaude = dirs.some((d) => CLAUDE_FILES.some((f) => existsSync(join(d, f))));
  if (!repoHasClaude) for (const d of dirs) add(claude, join(d, "AGENTS.md"), "always", { note: NATIVE + " (no CLAUDE.md)" }, true);
  for (const f of listFiles(join(o.root, ".claude", "rules"), ".md")) {
    const fm = frontmatter(read(f) ?? "");
    const scoped = fm.paths || fm.globs;
    add(claude, f, scoped ? "conditional" : "always", scoped ? { note: `only for ${scoped}` } : {}, true);
  }
  if (repoHasClaude && existsSync(join(o.root, "AGENTS.md")) && !claude.files.some((f) => f.abs === join(o.root, "AGENTS.md")))
    claude.warnings.push("AGENTS.md and CLAUDE.md both exist, but nothing imports AGENTS.md: Claude Code silently ignores AGENTS.md when a CLAUDE.md is present. Add `@AGENTS.md` to CLAUDE.md.");

  // Codex: ~/.codex then git root -> cwd; AGENTS.override.md wins over AGENTS.md in each dir.
  const codex = make("codex");
  const codexPick = (d: string) => (existsSync(join(d, "AGENTS.override.md")) ? join(d, "AGENTS.override.md") : join(d, "AGENTS.md"));
  add(codex, codexPick(join(o.home, ".codex")), "always");
  for (const d of dirs) add(codex, codexPick(d), "always");
  const codexBytes = codex.files.reduce((s, f) => s + Buffer.byteLength(read(f.abs) ?? ""), 0);
  if (codexBytes > 32 * 1024) codex.warnings.push(`Combined AGENTS.md size is ${Math.round(codexBytes / 1024)} KiB: Codex stops reading at 32 KiB by default, so later rules are dropped.`);

  // Gemini: context.fileName (or legacy contextFileName) from user + project settings; default GEMINI.md.
  const gemini = make("gemini");
  const names = (p: string): string[] | undefined => {
    try {
      const s = JSON.parse(readFileSync(p, "utf8"));
      const v = s?.context?.fileName ?? s?.contextFileName;
      return typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x: unknown) => typeof x === "string") : undefined;
    } catch {
      return undefined;
    }
  };
  const gNames = names(join(o.root, ".gemini", "settings.json")) ?? names(join(o.home, ".gemini", "settings.json")) ?? ["GEMINI.md"];
  for (const n of gNames) add(gemini, join(o.home, ".gemini", n), "always", {}, true);
  for (const d of dirs) for (const n of gNames) add(gemini, join(d, n), "always", {}, true);
  if (!gNames.includes("AGENTS.md") && existsSync(join(o.root, "AGENTS.md")) && existsSync(join(o.root, ".gemini")))
    gemini.warnings.push('AGENTS.md exists but Gemini is not pointed at it: set `context.fileName: "AGENTS.md"` in .gemini/settings.json.');

  // Cursor: .cursor/rules/*.mdc (alwaysApply), root AGENTS.md, legacy .cursorrules.
  const cursor = make("cursor");
  for (const f of listFiles(join(o.root, ".cursor", "rules"), ".mdc")) {
    const fm = frontmatter(read(f) ?? "");
    const always = fm.alwaysApply === "true";
    const text = add(cursor, f, always ? "always" : "conditional", always ? {} : { note: fm.globs ? `only for ${fm.globs}` : "when relevant/manual" });
    for (const t of findImports(text ?? "")) {
      const target = [resolve(dirname(f), t), resolve(o.root, t)].find((p) => existsSync(p));
      if (target) add(cursor, target, always ? "always" : "conditional", { via: display(f) });
      else cursor.brokenImports.push({ from: display(f), target: t });
    }
  }
  add(cursor, join(o.root, "AGENTS.md"), "always", { note: NATIVE });
  if (add(cursor, join(o.root, ".cursorrules"), "always", { note: "legacy format" }) !== undefined)
    cursor.warnings.push(".cursorrules is the legacy format: move it to .cursor/rules/*.mdc (npx @subtlegrain/dotrules adopt does this).");

  // Copilot: copilot-instructions.md, path-scoped instructions, AGENTS.md for the coding agent.
  const copilot = make("copilot");
  add(copilot, join(o.root, ".github", "copilot-instructions.md"), "always");
  for (const f of listFiles(join(o.root, ".github", "instructions"), ".instructions.md")) {
    const fm = frontmatter(read(f) ?? "");
    add(copilot, f, "conditional", { note: fm.applyTo ? `only for ${fm.applyTo}` : "path-scoped" });
  }
  add(copilot, join(o.root, "AGENTS.md"), "always", { note: NATIVE });

  // Devin Desktop (Windsurf): global rules, .devin/rules then .windsurf/rules (trigger), root AGENTS.md, legacy .windsurfrules.
  const windsurf = make("windsurf");
  add(windsurf, join(o.home, ".codeium", "windsurf", "memories", "global_rules.md"), "always");
  for (const f of [...listFiles(join(o.root, ".devin", "rules"), ".md"), ...listFiles(join(o.root, ".windsurf", "rules"), ".md")]) {
    const fm = frontmatter(read(f) ?? "");
    const always = fm.trigger === "always_on";
    add(windsurf, f, always ? "always" : "conditional", always ? {} : { note: `trigger: ${fm.trigger || "missing"}` });
  }
  add(windsurf, join(o.root, "AGENTS.md"), "always", { note: NATIVE });
  if (add(windsurf, join(o.root, ".windsurfrules"), "always", { note: "legacy format" }) !== undefined)
    windsurf.warnings.push(".windsurfrules is the legacy format: move it to .devin/rules/*.md (npx @subtlegrain/dotrules adopt does this).");
  for (const f of windsurf.files) {
    const global = f.scope === "global";
    const limit = global ? 6000 : 12000;
    if (f.chars > limit && f.abs !== join(o.root, "AGENTS.md"))
      windsurf.warnings.push(`${f.display} is ${f.chars.toLocaleString("en-US")} chars: Devin Desktop (Windsurf) drops ${global ? "global" : "workspace"} rules past ${limit.toLocaleString("en-US")} chars.`);
  }

  const all = [claude, codex, gemini, cursor, copilot, windsurf];
  for (const ctx of all) {
    ctx.alwaysTokens = ctx.files.filter((f) => f.mode === "always").reduce((s, f) => s + f.tokens, 0);
    for (const f of ctx.files) if (f.lines > 150) ctx.warnings.push(`${f.display} has ${f.lines} lines: past ~150, agents start skipping rules.`);
  }
  return all;
}

export function formatXray(ctxs: AgentContext[]): string {
  const out: string[] = [];
  const active = ctxs.filter((c) => c.files.length);
  if (!active.length) return "No agent instruction files found here or in your home folder. Run `npx @subtlegrain/dotrules` to create some.";
  for (const c of active) {
    out.push(pc.bold(`${AGENT_LABELS[c.agent]}`) + pc.dim(`  ~${c.alwaysTokens.toLocaleString()} tokens loaded every session`));
    c.files.forEach((f, i) => {
      const tag = f.mode === "always" ? pc.green("always") : pc.yellow("sometimes");
      const via = f.via ? pc.dim(` (imported by ${f.via})`) : "";
      const note = f.note ? pc.dim(` - ${f.note}`) : "";
      out.push(`  ${i + 1}. ${f.display}  ${pc.dim(`${f.lines} lines, ~${f.tokens} tok`)}  ${tag}${via}${note}`);
    });
    for (const b of c.brokenImports) out.push(`  ${pc.red("✖")} ${b.from} imports @${b.target}, which does not exist`);
    for (const w of c.warnings) out.push(`  ${pc.yellow("▲")} ${w}`);
    out.push("");
  }
  const missing = ctxs.filter((c) => !c.files.length).map((c) => AGENT_LABELS[c.agent]);
  if (missing.length) out.push(pc.dim(`Not set up: ${missing.join(", ")}`));
  out.push(pc.dim("Order = load order (global first). \"sometimes\" = only for matching files or when the agent decides."));
  out.push(pc.dim("Read AGENTS.md natively: Codex, Cursor, GitHub Copilot, Devin Desktop, and Claude Code when the repo has no CLAUDE.md."));
  return out.join("\n");
}
