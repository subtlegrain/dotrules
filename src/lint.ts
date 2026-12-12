import type { Stack } from "./types.js";

export type Level = "pass" | "warn" | "fail";

export interface Finding {
  level: Level;
  check: string;
  message: string;
  fix?: string;
}

export interface RuleFile {
  display: string;
  text: string;
  scope: "global" | "project";
  /** Agents that load this file. Undefined = assume all (duplicates then always count). */
  agents?: string[];
}

const codeFree = (text: string) => {
  let fenced = false;
  return text.split(/\r?\n/).map((l) => {
    if (/^\s*(```|~~~)/.test(l)) {
      fenced = !fenced;
      return "";
    }
    return fenced ? "" : l;
  });
};

// ---------- bloat ----------

export function checkBloat(files: RuleFile[]): Finding[] {
  return files.map((f) => {
    const n = f.text.split(/\r?\n/).length - (f.text.endsWith("\n") ? 1 : 0);
    if (n > 150) return { level: "fail", check: "bloat", message: `${f.display} has ${n} lines. Past ~150, agents follow rules less reliably and every session pays for them.`, fix: "Keep only rules the agent gets wrong without them; move reference docs to separate files." };
    if (n > 100) return { level: "warn", check: "bloat", message: `${f.display} has ${n} lines (aim for under 100).` };
    return { level: "pass", check: "bloat", message: `${f.display}: ${n} lines` };
  });
}

// ---------- vague rules ----------

const VAGUE: [RegExp, string][] = [
  [/\b(write|keep|produce)\s+(clean|good|nice|readable|maintainable|quality)\s+code\b/i, "say what clean means here, e.g. \"functions under 40 lines\""],
  [/\bfollow (the )?best practices\b/i, "name the practice, e.g. \"use parameterized SQL queries\""],
  [/\bbe careful\b/i, "say what to check, e.g. \"run `<test cmd>` before committing\""],
  [/\buse (your )?(common sense|good judg(e)?ment)\b/i, "replace with the concrete decision rule"],
  [/\bmake sure (it|everything|things) works?\b/i, "name the command that proves it works"],
  [/\b(as|when|if) (needed|appropriate|necessary)\b/i, "say when, exactly"],
  [/\bhigh[- ]quality\b/i, "define the bar (tests? types? review?)"],
  [/\b(properly|correctly|appropriately)\b(?![^`]*`)/i, "say what correct looks like"],
];

export function checkVague(files: RuleFile[]): Finding[] {
  const out: Finding[] = [];
  for (const f of files) {
    codeFree(f.text).forEach((line, i) => {
      if (!/^\s*([-*]|\d+\.)\s/.test(line)) return; // only rule bullets
      for (const [re, tip] of VAGUE)
        if (re.test(line)) {
          out.push({ level: "warn", check: "vague", message: `${f.display}:${i + 1} vague rule "${line.trim().slice(0, 70)}"`, fix: tip });
          break;
        }
    });
  }
  return out;
}

// ---------- duplicates ----------

export const normalizeRule = (l: string) =>
  l
    .toLowerCase()
    .replace(/^\s*([-*]|\d+\.)\s+/, "")
    .replace(/[`*_"'.,:;!()]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export function checkDuplicates(files: RuleFile[]): Finding[] {
  const where = new Map<string, RuleFile[]>();
  for (const f of files)
    for (const line of codeFree(f.text)) {
      if (!/^\s*([-*]|\d+\.)\s/.test(line)) continue;
      const k = normalizeRule(line);
      if (k.length < 20) continue;
      const list = where.get(k) ?? [];
      if (!list.includes(f)) list.push(f);
      where.set(k, list);
    }
  // Only a duplicate if two copies reach the same agent (e.g. global CLAUDE.md + project AGENTS.md for Claude).
  const shareAgent = (a: RuleFile, b: RuleFile) => !a.agents || !b.agents || a.agents.some((x) => b.agents!.includes(x));
  const out: Finding[] = [];
  for (const [k, list] of where) {
    const hit = list.filter((a) => list.some((b) => b !== a && shareAgent(a, b)));
    if (hit.length > 1)
      out.push({ level: "warn", check: "duplicate", message: `Same rule in ${hit.map((f) => f.display).join(" and ")}: "${k.slice(0, 60)}"`, fix: "Keep it once; every copy costs tokens every session." });
  }
  return out;
}

// ---------- stale commands ----------

const PM_BUILTINS: Record<string, string[]> = {
  pnpm: ["install", "i", "add", "remove", "rm", "update", "up", "exec", "dlx", "run", "create", "outdated", "why", "store", "publish", "audit", "list", "ls", "link", "prune", "rebuild", "init", "approve-builds", "env", "setup"],
  npm: ["install", "i", "ci", "run", "exec", "init", "publish", "audit", "ls", "outdated", "update", "uninstall", "link", "pack", "view", "version"],
  yarn: ["install", "add", "remove", "run", "dlx", "exec", "up", "upgrade", "why", "init", "workspace", "workspaces", "set", "config"],
  bun: ["install", "add", "remove", "run", "x", "update", "create", "init", "build", "pm", "link", "test"],
};

/** Commands inside backticks like `pnpm lint` / `npm run build` that don't match this repo. */
export function checkCommands(files: RuleFile[], stack: Stack): Finding[] {
  const out: Finding[] = [];
  const pm = stack.packageManager;
  if (!pm) return out;
  const scripts = stack.scripts;
  for (const f of files) {
    if (f.scope !== "project") continue;
    for (const m of f.text.matchAll(/`((?:pnpm|npm|yarn|bun)\s[^`]+)`/g)) {
      for (const part of m[1].split(/&&|\|\||;/)) {
        const words = part.trim().split(/\s+/);
        const tool = words[0];
        if (!(tool in PM_BUILTINS)) continue;
        if (tool !== pm) {
          out.push({ level: "warn", check: "commands", message: `${f.display} says \`${part.trim()}\` but this repo uses ${pm}.`, fix: `Use \`${pm} ...\` so the agent doesn't create a second lockfile.` });
          continue;
        }
        let script = words[1];
        if (!script || script.startsWith("-")) continue;
        if (script === "run") script = words[2];
        else if (script === "test" || script === "t") script = "test";
        else if (PM_BUILTINS[tool].includes(script)) continue;
        if (script && !(script in scripts))
          out.push({ level: "fail", check: "commands", message: `${f.display} tells the agent to run \`${part.trim()}\`, but package.json has no "${script}" script.`, fix: `Add the script or fix the rule (available: ${Object.keys(scripts).slice(0, 6).join(", ") || "none"}).` });
      }
    }
  }
  return out;
}

// ---------- secrets pasted into rule files ----------

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, "API key (sk-...)"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "Google API key"],
];

export function checkSecrets(files: RuleFile[]): Finding[] {
  const out: Finding[] = [];
  for (const f of files)
    for (const [re, what] of SECRET_PATTERNS)
      if (re.test(f.text)) out.push({ level: "fail", check: "secrets", message: `${f.display} appears to contain a ${what}. Agents send this file to the model every session.`, fix: "Remove it, rotate the key, and reference an env var name instead." });
  return out;
}

// ---------- global vs project conflicts ----------

const has = (files: RuleFile[], re: RegExp) => files.some((f) => re.test(f.text));

export function checkConflicts(files: RuleFile[]): Finding[] {
  const g = files.filter((f) => f.scope === "global");
  const p = files.filter((f) => f.scope === "project");
  if (!g.length || !p.length) return [];
  const out: Finding[] = [];
  const overrides = has(p, /\boverrides?\b/i);
  const pairs: [RegExp, RegExp, string][] = [
    [/\b(3|three)[- ]line(s)?\b[^\n]*(summary|update|what works)|what works now/i, /check-in question|mentor|learning mode/i, "Global asks for a 3-line closing summary; project (learning mode) asks for a check-in question."],
    [/wait for (my |a )?["“]?yes|plan first|propose a [^\n]*plan/i, /don'?t ask (for )?(confirmation|permission)|without asking|just do it|ask only when blocked/i, "Global says plan first and wait for approval; project says act without asking."],
    [/conventional commits/i, /no (strict )?commit (format|convention)/i, "Global and project disagree on commit message format."],
  ];
  for (const [gRe, pRe, msg] of pairs)
    if (has(g, gRe) && has(p, pRe) && !overrides)
      out.push({ level: "warn", check: "conflict", message: msg, fix: "Add one explicit line to the project file, e.g. \"This project overrides the global X rule: ...\"." });
  return out;
}

export function lintAll(files: RuleFile[], stack: Stack): Finding[] {
  return [...checkBloat(files), ...checkSecrets(files), ...checkCommands(files, stack), ...checkConflicts(files), ...checkVague(files), ...checkDuplicates(files)];
}
