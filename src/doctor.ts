import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pc from "picocolors";
import { xray } from "./context.js";
import { type Env, ghInstallHint, gitInstallHint, run } from "./detect.js";
import { type Finding, type RuleFile, lintAll } from "./lint.js";
import { checkDrift } from "./sync.js";
import type { Stack } from "./types.js";
import { EXCLUDE_HEADER } from "./writer.js";

export interface Section {
  title: string;
  findings: Finding[];
}

export interface DoctorInput {
  root: string;
  home: string;
  env: Env;
  stack: Stack;
  platform?: NodeJS.Platform;
}

const readJson = (p: string): Record<string, any> | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
};
const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

const tracked = (root: string, paths: string[]): string[] => {
  if (!paths.length) return [];
  const r = run("git", ["ls-files", "--", ...paths], root);
  return r.ok ? r.out.split("\n").filter(Boolean) : [];
};

/** Instruction files every agent would load (deduplicated across agents). */
export function ruleFiles(root: string, home: string, gitRoot?: string): RuleFile[] {
  const seen = new Map<string, RuleFile>();
  for (const ctx of xray({ root, home, gitRoot }))
    for (const f of ctx.files) {
      const rf = seen.get(f.abs) ?? { display: f.display, text: read(f.abs) ?? "", scope: f.scope, agents: [] };
      rf.agents!.push(ctx.agent);
      seen.set(f.abs, rf);
    }
  return [...seen.values()];
}

export function doctor(i: DoctorInput): Section[] {
  const sections: Section[] = [];
  const { root, home, env } = i;

  // 1. Instruction files: size, vagueness, duplicates, stale commands, secrets, conflicts.
  const files = ruleFiles(root, home, env.gitRoot);
  const lint = files.length ? lintAll(files, i.stack) : [{ level: "warn" as const, check: "files", message: "No AI instruction files found.", fix: "Run `npx @subtlegrain/dotrules` to create them." }];
  sections.push({ title: "Instruction files", findings: lint });

  // 2. Wiring: does each agent actually see the shared rules?
  const wiring: Finding[] = [];
  for (const ctx of xray({ root, home, gitRoot: env.gitRoot })) {
    for (const b of ctx.brokenImports) wiring.push({ level: "fail", check: "import", message: `${b.from} imports @${b.target}, which does not exist.` });
    for (const w of ctx.warnings) if (!/lines: past ~150/.test(w)) wiring.push({ level: "warn", check: "wiring", message: w });
  }
  const drift = checkDrift(root);
  // sync reports the same missing import with a fix attached; keep that one.
  if (drift.items.some((d) => d.status === "no-import")) {
    const k = wiring.findIndex((w) => w.message.startsWith("AGENTS.md and CLAUDE.md both exist"));
    if (k >= 0) wiring.splice(k, 1);
  }
  for (const d of drift.items)
    wiring.push({ level: d.status === "ok" ? "pass" : "warn", check: "sync", message: d.message, fix: d.fix ? "Run `npx @subtlegrain/dotrules sync`." : undefined });
  sections.push({ title: "Wiring & drift", findings: dedupe(wiring) });

  // 3. Git safety.
  const git: Finding[] = [];
  if (env.isRepo) {
    const exclude = env.excludePath ? read(env.excludePath) ?? "" : "";
    const ours = exclude.includes(EXCLUDE_HEADER)
      ? exclude.split(EXCLUDE_HEADER)[1].split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
      : [];
    const localOnly = [...new Set([".claude/settings.local.json", ".claude/checklist.md", "CLAUDE.local.md", ...ours.map((p) => p.replace(/^\//, "").replace(/\/$/, ""))])];
    const leaked = tracked(root, localOnly.filter((p) => existsSync(join(root, p))));
    if (leaked.length)
      git.push({ level: "fail", check: "leak", message: `Local-only AI files are tracked by git: ${leaked.join(", ")}. .git/info/exclude cannot hide files git already tracks.`, fix: `git rm --cached -r ${leaked.join(" ")}  (keeps the files on disk)` });
    else git.push({ level: "pass", check: "leak", message: ours.length ? `Local-only AI files stay out of git (${ours.length} excluded paths)` : "No local-only AI files are tracked" });

    const envIgnored = run("git", ["check-ignore", "-q", ".env"], root).ok;
    const envExists = existsSync(join(root, ".env"));
    if (tracked(root, envExists ? [".env"] : []).length) git.push({ level: "fail", check: "env", message: ".env is committed to git.", fix: "git rm --cached .env, add .env to .gitignore, and rotate every key in it." });
    else if (!envIgnored) git.push({ level: envExists ? "fail" : "warn", check: "env", message: `.env is not in .gitignore${envExists ? " and the file exists" : ""}.`, fix: "echo '.env' >> .gitignore" });
    else git.push({ level: "pass", check: "env", message: ".env is git-ignored" });
  } else git.push({ level: "warn", check: "repo", message: "Not a git repository.", fix: "git init" });
  sections.push({ title: "Git safety", findings: git });

  // 4. Claude Code settings: attribution + enforced secret rules.
  const claude: Finding[] = [];
  const local = readJson(join(root, ".claude", "settings.local.json"));
  if (existsSync(join(root, ".claude", "settings.local.json"))) {
    const a = local?.attribution;
    if (!local) claude.push({ level: "fail", check: "attribution", message: ".claude/settings.local.json is not valid JSON." });
    else if (a && a.commit === "" && a.pr === "") claude.push({ level: "pass", check: "attribution", message: "Claude commit/PR attribution is hidden" });
    else if (local.includeCoAuthoredBy === false) claude.push({ level: "warn", check: "attribution", message: "Uses deprecated includeCoAuthoredBy.", fix: 'Use { "attribution": { "commit": "", "pr": "" } }' });
    else claude.push({ level: "warn", check: "attribution", message: "Claude attribution is still on in settings.local.json (fine if intended).", fix: 'Add { "attribution": { "commit": "", "pr": "" } }' });
  }
  const usesClaude = existsSync(join(root, "CLAUDE.md")) || existsSync(join(root, ".claude"));
  if (usesClaude && existsSync(join(root, ".env"))) {
    const deny = [join(root, ".claude", "settings.json"), join(root, ".claude", "settings.local.json"), join(home, ".claude", "settings.json")]
      .flatMap((p) => (readJson(p)?.permissions?.deny ?? []) as string[]);
    if (deny.some((d) => /Read\([^)]*\.env/.test(d))) claude.push({ level: "pass", check: "guardrail", message: "Claude Code is blocked from reading .env (enforced)" });
    else claude.push({ level: "warn", check: "guardrail", message: "A .env file exists and nothing stops Claude Code from reading it; a rule alone is only a request.", fix: 'Add "Read(./.env)" to permissions.deny in .claude/settings.json (dotrules does this).' });
  }
  if (claude.length) sections.push({ title: "Claude Code settings", findings: claude });

  // 5. Tools.
  const tools: Finding[] = [];
  tools.push(env.git ? { level: "pass", check: "git", message: `git ${env.git}` } : { level: "fail", check: "git", message: "git is not installed.", fix: gitInstallHint(i.platform) });
  if (!env.gh) tools.push({ level: "warn", check: "gh", message: "GitHub CLI (gh) is not installed; agents can't open PRs or read CI for you.", fix: ghInstallHint(i.platform) });
  else {
    tools.push({ level: "pass", check: "gh", message: `gh ${env.gh}` });
    tools.push(env.ghAuthed ? { level: "pass", check: "gh-auth", message: `gh is logged in${env.ghUser ? ` as ${env.ghUser}` : ""}` } : { level: "warn", check: "gh-auth", message: "gh is not logged in.", fix: "gh auth login" });
  }
  sections.push({ title: "Tools", findings: tools });
  return sections;
}

const dedupe = (f: Finding[]) => f.filter((x, k) => f.findIndex((y) => y.message === x.message) === k);

export const counts = (sections: Section[]) => {
  const all = sections.flatMap((s) => s.findings);
  return { pass: all.filter((f) => f.level === "pass").length, warn: all.filter((f) => f.level === "warn").length, fail: all.filter((f) => f.level === "fail").length };
};

const ICON = { pass: pc.green("✔"), warn: pc.yellow("▲"), fail: pc.red("✖") };

export function formatDoctor(sections: Section[], verbose = false): string {
  const out: string[] = [];
  for (const s of sections) {
    out.push(pc.bold(s.title));
    const passes = s.findings.filter((f) => f.level === "pass");
    const shown = verbose ? s.findings : s.findings.filter((f) => f.level !== "pass");
    if (!s.findings.length) out.push(pc.dim("  nothing to check"));
    for (const f of shown) {
      out.push(`  ${ICON[f.level]} ${f.message}`);
      if (f.fix && f.level !== "pass") out.push(pc.dim(`      fix: ${f.fix}`));
    }
    if (!verbose && passes.length) out.push(`  ${ICON.pass} ${pc.dim(passes.length === 1 ? passes[0].message : `${passes.length} checks passed`)}`);
    out.push("");
  }
  const c = counts(sections);
  out.push(`${pc.green(`${c.pass} pass`)}  ${pc.yellow(`${c.warn} warn`)}  ${pc.red(`${c.fail} fail`)}`);
  return out.join("\n");
}
