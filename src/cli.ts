import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { relative } from "node:path";
import { parseArgs } from "node:util";
import * as p from "@clack/prompts";
import pc from "picocolors";
import { findSources, planAdopt } from "./adopt.js";
import { formatXray, xray } from "./context.js";
import { detectAgentsInUse, detectEnv, detectStack, type Env, ghInstallHint, gitInstallHint, run, verifyChain } from "./detect.js";
import { counts, doctor, formatDoctor } from "./doctor.js";
import { TOPICS, formatTopic, topicList } from "./explain.js";
import { HOOK_LINE, checkDrift, installHook } from "./sync.js";
import { HYGIENE, HYGIENE_ORDER, PRESETS_INFO } from "./templates/presets.js";
import { generate, usesSharedSource } from "./templates/index.js";
import { AGENTS, AGENT_LABELS, type AgentId, type Answers, PRESETS, type Preset, type Scope, type Stack, type Visibility } from "./types.js";
import { type ApplyResult, type Decision, type ManifestEntry, type PlanItem, type Roots, applyPlan, lineDiff, manifestPath, planAll, readManifest, removeWithBackup, undo } from "./writer.js";

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "dev";

const HELP = `${pc.bold("dotrules")} - set up AI coding agents with short rules they actually follow

${pc.bold("Usage")}
  npx @subtlegrain/dotrules [command] [options]

${pc.bold("Commands")}
  init              Interactive setup wizard (default)
  adopt             Merge your existing rule files into one AGENTS.md + thin bridges
  context           Context X-ray: which files each agent loads, in order, and their token cost
  doctor            Audit rule files, wiring, git safety and git/gh readiness (exit 1 on fail)
  sync              Re-point tool files at AGENTS.md  (--check: exit 1 on drift, for CI)
  undo              Revert the last dotrules run (only files still unchanged since)
  explain [topic]   Plain-English guide to every file and workflow

${pc.bold("Options")}
  --dry-run                    Print every file and its content; write nothing
  -y, --yes                    No questions; use detected/flag values (existing files are skipped)
  --preset <name>              shipping | learning | production (implies --yes)
  --agents <list>              claude,codex,gemini,cursor,copilot,devin (alias: windsurf)
  --scope <name>               project | global | stealth
  --force                      With --yes: back up (.bak) and overwrite existing files
  --hide-attribution           Hide Claude's Co-Authored-By / PR footer (local settings)
  --private | --public         Repo visibility (private adds a "verify locally" rule)
  --checklist                  Add a local .claude/checklist.md
  --no-guardrails              Don't enforce secret rules in tool settings
  --check                      (sync) exit 1 if tool files drifted from AGENTS.md
  --install-hook               (sync) add a local pre-commit drift check
  --verbose                    (doctor) show every passing check
`;

const ROOT = process.cwd();
const HOME = process.env.DOTRULES_HOME || homedir();
const roots: Roots = { root: ROOT, home: HOME };
const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** Where this folder sits inside the repo ("" at the top), for anchoring .git/info/exclude patterns. */
function repoPrefix(env: Env): string {
  if (!env.gitRoot) return "";
  try {
    return relative(realpathSync(env.gitRoot), realpathSync(ROOT));
  } catch {
    return "";
  }
}

function must<T>(v: T): Exclude<T, symbol> {
  if (p.isCancel(v)) {
    p.cancel("Cancelled. Nothing else was written.");
    process.exit(0);
  }
  return v as Exclude<T, symbol>;
}

const say = (lines: string | string[]) => p.log.message(pc.dim(Array.isArray(lines) ? lines.join("\n") : lines));
const shown = (i: PlanItem) => (i.file.base === "home" ? `~/${i.file.path}` : i.file.path);

// ---------- args ----------

type Flags = {
  "dry-run"?: boolean;
  yes?: boolean;
  preset?: string;
  agents?: string;
  scope?: string;
  force?: boolean;
  "hide-attribution"?: boolean;
  private?: boolean;
  public?: boolean;
  checklist?: boolean;
  "no-guardrails"?: boolean;
  check?: boolean;
  "install-hook"?: boolean;
  verbose?: boolean;
  help?: boolean;
  version?: boolean;
};

function parse(): { cmd: string; rest: string[]; f: Flags } {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      yes: { type: "boolean", short: "y" },
      preset: { type: "string" },
      agents: { type: "string" },
      scope: { type: "string" },
      force: { type: "boolean" },
      "hide-attribution": { type: "boolean" },
      private: { type: "boolean" },
      public: { type: "boolean" },
      checklist: { type: "boolean" },
      "no-guardrails": { type: "boolean" },
      check: { type: "boolean" },
      "install-hook": { type: "boolean" },
      verbose: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  return { cmd: positionals[0] ?? "init", rest: positionals.slice(1), f: values as Flags };
}

function fail(msg: string): never {
  console.error(`${pc.red("✖")} ${msg}`);
  process.exit(2);
}

// ---------- init ----------

function answersFromFlags(f: Flags, stack: Stack): Answers {
  const scope = (f.scope ?? "project") as Scope;
  if (!["project", "global", "stealth"].includes(scope)) fail(`Unknown --scope "${f.scope}". Use project, global or stealth.`);
  const preset = (f.preset ?? "shipping") as Preset;
  if (!PRESETS.includes(preset)) fail(`Unknown --preset "${f.preset}". Use ${PRESETS.join(", ")}.`);
  let agents: AgentId[];
  if (f.agents) {
    agents = f.agents.split(",").map((s) => s.trim().toLowerCase()).map((s) => (s === "devin" ? "windsurf" : s)) as AgentId[];
    const bad = agents.filter((a) => !AGENTS.includes(a));
    if (bad.length) fail(`Unknown agent(s): ${bad.join(", ")}. Use claude, codex, gemini, cursor, copilot, devin.`);
  } else {
    const found = scope === "global" ? [] : detectAgentsInUse(ROOT);
    agents = [...new Set<AgentId>(["claude", "codex", ...found])];
  }
  void stack;
  return {
    scope,
    agents,
    preset,
    hygiene: [...HYGIENE_ORDER],
    hideAttribution: Boolean(f["hide-attribution"]),
    visibility: f.private ? "private" : f.public ? "public" : "unknown",
    checklist: Boolean(f.checklist),
    guardrails: !f["no-guardrails"],
  };
}

function repoVisibility(env: Env): Visibility {
  if (!env.ghAuthed || !env.isRepo) return "unknown";
  const r = run("gh", ["repo", "view", "--json", "isPrivate", "-q", ".isPrivate"], ROOT);
  return r.ok ? (r.out.trim() === "true" ? "private" : "public") : "unknown";
}

async function wizard(stack: Stack, env: Env): Promise<Answers> {
  // a. Scope
  p.log.step("1/5  Where should the rules live?");
  say("Project rules are shared with your team via git. Global rules follow you into every repo. Stealth keeps everything on your machine only.");
  const scope = must(
    await p.select<Scope>({
      message: "Scope",
      options: [
        { value: "project", label: "Project setup", hint: "files in this repo, committed" },
        { value: "global", label: "Global user setup", hint: "~/.claude/CLAUDE.md, ~/.gemini/GEMINI.md, ~/.codex/AGENTS.md" },
        { value: "stealth", label: "Stealth local-only", hint: env.isRepo ? "listed in .git/info/exclude, never in git status" : "needs a git repo", disabled: !env.isRepo },
      ],
    }),
  );

  // b. Agents
  p.log.step("2/5  Which agents do you use?");
  say("Pick every tool you (or your team) use here. With 2+ tools, AGENTS.md holds the rules once and each tool gets a 1-line pointer, so rules never drift.");
  const detected = scope === "global" ? [] : detectAgentsInUse(ROOT);
  const agents = must(
    await p.multiselect<AgentId>({
      message: "Agents (space to toggle, enter to confirm)",
      options: AGENTS.map((a) => ({ value: a, label: AGENT_LABELS[a], hint: detected.includes(a) ? "detected" : undefined })),
      initialValues: detected.length ? detected : ["claude", "codex"],
      required: true,
    }),
  );
  if (scope !== "global" && usesSharedSource(agents))
    say(["AGENTS.md will be the single source of truth.", "Claude gets `@AGENTS.md`, Gemini gets a settings pointer, Cursor/Copilot/Devin Desktop get 1-line bridge rules."]);

  // c. Preset
  p.log.step("3/5  How should the agent work with you?");
  say("This sets the agent's habits: how much it plans, explains and checks before saying done.");
  const preset = must(
    await p.select<Preset>({ message: "Workflow preset", options: PRESETS.map((k) => ({ value: k, label: PRESETS_INFO[k].label, hint: PRESETS_INFO[k].hint })) }),
  );

  // d. Hygiene
  p.log.step("4/5  Token & quota hygiene");
  say("Each of these cuts wasted tokens or prevents a costly mistake. All are on by default; untoggle any you don't want.");
  const hygiene = must(
    await p.multiselect({
      message: "Hygiene rules",
      options: HYGIENE_ORDER.map((h) => ({ value: h, label: HYGIENE[h].label, hint: HYGIENE[h].claudeOnly ? "Claude Code" : undefined })),
      initialValues: [...HYGIENE_ORDER],
      required: false,
    }),
  );
  let guardrails = false;
  if (hygiene.includes("secrets")) {
    say("A rule is a request; the model can still slip. Guardrails block it in the tool's own settings (Claude deny list, .cursorignore, .geminiignore).");
    guardrails = must(await p.confirm({ message: "Also enforce the secrets rule with guardrails?", initialValue: true }));
  }

  // e. Git & attribution
  p.log.step("5/5  Git, attribution & GitHub");
  let hideAttribution = false;
  if (agents.includes("claude")) {
    say("Claude Code adds a Co-Authored-By trailer to commits and a footer to PRs. You can hide it just for you.");
    hideAttribution = must(await p.confirm({ message: "Hide AI attribution on commits/PRs?", initialValue: false }));
  }
  let visibility: Visibility = "unknown";
  let checklist = false;
  if (scope !== "global") {
    const guess = repoVisibility(env);
    say("Private repos get limited free GitHub Actions minutes, so the agent should verify locally instead of pushing to 'see if CI passes'.");
    visibility = must(
      await p.select<Visibility>({
        message: "Is this repo private or public?",
        initialValue: guess,
        options: [
          { value: "private", label: "Private", hint: guess === "private" ? "detected via gh" : undefined },
          { value: "public", label: "Public", hint: guess === "public" ? "detected via gh" : undefined },
          { value: "unknown", label: "Skip" },
        ],
      }),
    );
    if (agents.includes("claude") && env.isRepo) {
      say("A local checklist helps the agent track multi-phase work across sessions. It stays out of git.");
      checklist = must(await p.confirm({ message: "Add a local .claude/checklist.md?", initialValue: false }));
    }
  }
  void stack;
  return { scope, agents, preset, hygiene, hideAttribution, visibility, checklist, guardrails };
}

async function askConflict(item: PlanItem): Promise<Decision> {
  for (let previewed = false; ; previewed = true) {
    const choice = must(
      await p.select<"write" | "skip" | "diff">({
        message: `${shown(item)} already exists`,
        initialValue: previewed ? "skip" : "diff",
        options: [
          { value: "diff", label: "Preview diff" },
          { value: "write", label: "Backup (.bak) & overwrite" },
          { value: "skip", label: "Skip", hint: "keep yours" },
        ],
      }),
    );
    if (choice !== "diff") return choice;
    const diff = lineDiff(item.existing ?? "", item.next).map((l) => (l.startsWith("+") ? pc.green(l) : l.startsWith("-") ? pc.red(l) : pc.dim(l)));
    p.log.message(diff.join("\n") || pc.dim("(no differences)"));
  }
}

function printDryRun(items: PlanItem[], excludes: string[], notes: string[]): void {
  const label: Record<PlanItem["status"], string> = { create: pc.green("create"), conflict: pc.yellow("exists → would ask"), merge: pc.cyan("merge keys/lines"), same: pc.dim("unchanged"), invalid: pc.red("invalid, skip") };
  console.log(pc.bold(`dotrules --dry-run: ${items.length} file(s), nothing written\n`));
  for (const i of items) {
    console.log(`${pc.bold(shown(i))}  ${label[i.status]}${i.file.enforced ? pc.magenta("  [enforced]") : ""}`);
    console.log(pc.dim(`↳ ${i.file.description}`));
    console.log(i.next.replace(/\n$/, ""));
    console.log(pc.dim("─".repeat(60)));
  }
  if (excludes.length) console.log(`${pc.bold(".git/info/exclude")} would get: ${[...new Set(excludes)].join("  ")}`);
  for (const n of notes) console.log(`${pc.yellow("note")} ${n}`);
}

function closing(works: string, decide: string, next: string): void {
  const lines = [`${pc.green("What works now:")} ${works}`, `${pc.yellow("Needs your decision:")} ${decide}`, `${pc.cyan("Simplest next step:")} ${next}`];
  if (isTTY) p.outro(lines.join("\n"));
  else console.log(`\n${lines.join("\n")}`);
}

function report(res: ApplyResult, log: (s: string) => void): void {
  for (const w of res.written) log(`${pc.green("✔")} ${shown(w.item)}${w.backup ? pc.dim(`  (backup: ${w.backup.split(/[\\/]/).pop()})`) : ""}${w.item.status === "merge" ? pc.dim("  merged, your keys kept") : ""}`);
  for (const s of res.unchanged) log(`${pc.dim("=")} ${shown(s)} ${pc.dim("already up to date")}`);
  for (const s of res.skipped) log(`${pc.yellow("–")} ${shown(s)} ${pc.dim("skipped (exists; use --force or run interactively)")}`);
  for (const s of res.invalid) log(`${pc.red("✖")} ${shown(s)} ${pc.dim(s.reason ?? "")}`);
  if (res.excluded.length) log(`${pc.green("✔")} .git/info/exclude += ${res.excluded.join("  ")}`);
}

async function gitGhStep(env: Env, interactive: boolean): Promise<string | undefined> {
  const out = (s: string) => (interactive ? p.log.message(s) : console.log(s));
  if (!env.git) {
    out(`${pc.red("✖")} git not found. Install: ${pc.bold(gitInstallHint())}`);
    return "install git";
  }
  if (!env.gh) {
    out(`${pc.yellow("▲")} GitHub CLI (gh) not found. It lets agents open PRs and read CI. Install: ${pc.bold(ghInstallHint())}`);
    return `install gh (${ghInstallHint()})`;
  }
  if (env.ghAuthed) {
    out(`${pc.green("✔")} git ${env.git} · gh ${env.gh} · logged in${env.ghUser ? ` as ${env.ghUser}` : ""}`);
    return undefined;
  }
  out(`${pc.yellow("▲")} gh is installed but not logged in.`);
  if (!interactive) return "run `gh auth login`";
  const go = must(await p.confirm({ message: "Walk through `gh auth login` now?", initialValue: true }));
  if (!go) return "run `gh auth login` later";
  p.note(
    ["1. Where do you use GitHub? → GitHub.com", "2. Preferred protocol → HTTPS", "3. Authenticate Git with your credentials? → Yes", "4. How to authenticate? → Login with a web browser", "5. Copy the one-time code, press Enter, paste it in the browser"].join("\n"),
    "gh auth login: what to pick",
  );
  const r = spawnSync("gh", ["auth", "login"], { stdio: "inherit" });
  return r.status === 0 ? undefined : "finish `gh auth login`";
}

async function cmdInit(f: Flags): Promise<void> {
  const nonInteractive = Boolean(f.yes || f.preset || f["dry-run"] && !isTTY);
  if (!nonInteractive && !isTTY) fail("No interactive terminal. Use --yes (or --preset <name>) for non-interactive setup, or --dry-run to preview.");
  const interactive = !nonInteractive;
  const stack = detectStack(ROOT);
  const env = detectEnv(ROOT);

  if (interactive) {
    p.intro(pc.bgCyan(pc.black(" dotrules ")));
    const c = stack.commands;
    const rows = [
      `Stack: ${stack.labels.join(", ") || "not detected (rules will say: ask before assuming tools)"}`,
      ...(["build", "lint", "typecheck", "test"] as const).filter((k) => c[k]).map((k) => `${k.padEnd(9)} ${c[k]}`),
      `git ${env.git ?? pc.red("missing")} · gh ${env.gh ?? pc.yellow("missing")}${env.gh ? (env.ghAuthed ? " (logged in)" : pc.yellow(" (not logged in)")) : ""}`,
    ];
    p.note(rows.join("\n"), "Detected");
    const sources = findSources(ROOT);
    if (sources.length >= 2) {
      say(`You already have rules in ${sources.map((s) => s.path).join(", ")}. Merging them first avoids two rulebooks that contradict each other.`);
      const merge = must(await p.confirm({ message: "Merge existing rules into one AGENTS.md first (dotrules adopt)?", initialValue: true }));
      if (merge) return cmdAdopt(f, true);
    }
  }

  const a = interactive ? await wizard(stack, env) : answersFromFlags(f, stack);
  if (a.scope === "stealth" && !env.isRepo) fail("Stealth mode needs a git repository (it uses .git/info/exclude). Run `git init` first.");

  const gen = generate(a, stack);
  // Keep .env out of git: .gitignore for normal setups, the private exclude list in stealth mode.
  const extraExcludes: string[] = [];
  if (env.isRepo && a.scope !== "global" && a.hygiene.includes("secrets") && !run("git", ["check-ignore", "-q", ".env"], ROOT).ok) {
    if (a.scope === "stealth") extraExcludes.push("/.env");
    else gen.files.push({ path: ".gitignore", base: "project", kind: "lines", content: ".env\n", description: "Keeps .env (your secrets) out of git." });
  }
  const items = planAll(gen.files, roots);
  const excludes = [...gen.files.filter((x) => x.exclude && a.scope !== "global").map((x) => x.exclude!), ...extraExcludes];

  if (f["dry-run"]) {
    printDryRun(items, env.isRepo ? excludes : [], gen.notes);
    return;
  }

  if (interactive) {
    const list = items.map((i) => `${i.status === "create" ? pc.green("+") : i.status === "same" ? pc.dim("=") : pc.yellow("~")} ${shown(i)}  ${pc.dim(i.file.description)}`);
    p.note(list.join("\n"), "Files");
    const go = must(await p.confirm({ message: `Write ${items.filter((i) => i.status !== "same").length} file(s)? (existing files: you choose per file)`, initialValue: true }));
    if (!go) {
      p.cancel("Nothing written.");
      return;
    }
  }

  const res = await applyPlan(items, {
    ...roots,
    decide: interactive ? askConflict : async () => (f.force ? "write" : "skip"),
    excludePath: a.scope !== "global" && env.isRepo ? env.excludePath : undefined,
    excludePrefix: repoPrefix(env),
    extraExcludes,
    manifestFile: manifestPath(ROOT, HOME, a.scope === "global"),
  });
  const log = interactive ? (s: string) => p.log.message(s) : (s: string) => console.log(s);
  report(res, log);

  const enforced = res.written.concat(res.unchanged.map((item) => ({ item }))).filter((w) => w.item.file.enforced).map((w) => shown(w.item));
  if (enforced.length) log(`${pc.magenta("Enforced by tool settings")} (not just requested): ${enforced.join(", ")}`);
  for (const n of gen.notes) log(`${pc.yellow("note")} ${n}`);

  const ghTodo = await gitGhStep(env, interactive);
  const chain = verifyChain(stack.commands);
  const decisions = [
    ...(res.skipped.length ? [`${res.skipped.length} existing file(s) kept as-is (${res.skipped.map(shown).join(", ")})`] : []),
    ...(ghTodo ? [ghTodo] : []),
  ];
  closing(
    `${res.written.length} file(s) written for ${a.agents.map((x) => AGENT_LABELS[x].split(" (")[0]).join(", ")}${chain ? `; agents will verify with \`${chain}\`` : ""}.`,
    decisions.join("; ") || "Nothing.",
    "Run `npx @subtlegrain/dotrules doctor` (and `npx @subtlegrain/dotrules undo` if you want it all back).",
  );
}

// ---------- adopt ----------

async function cmdAdopt(f: Flags, fromWizard = false): Promise<void> {
  const interactive = isTTY && !f.yes;
  const stack = detectStack(ROOT);
  const env = detectEnv(ROOT);
  const plan = planAdopt(ROOT, stack);
  const out = interactive ? (s: string) => p.log.message(s) : (s: string) => console.log(s);
  if (!fromWizard && interactive) p.intro(pc.bgCyan(pc.black(" dotrules adopt ")));
  if (!plan.sources.length) {
    out("No existing rule files to adopt. Run `npx @subtlegrain/dotrules` to create fresh ones.");
    return;
  }
  out(`${pc.bold("Merging")} ${plan.sources.map((s) => s.path).join(", ")} → AGENTS.md (${plan.lines} lines, duplicates removed)`);
  for (const c of plan.conflicts) out(`${pc.yellow("▲ contradiction")} ${c}`);
  if (plan.lines > 80) out(`${pc.yellow("▲")} Merged file is ${plan.lines} lines. dotrules never deletes your rules; run \`npx @subtlegrain/dotrules doctor\` to see what to trim.`);
  for (const r of plan.remove) out(`${pc.dim("→")} ${r} will be moved to ${r}.bak (merged into AGENTS.md, so it isn't loaded twice)`);

  const items = planAll(plan.files, roots);
  if (f["dry-run"]) {
    printDryRun(items, [], []);
    return;
  }
  if (interactive) {
    p.note(plan.agentsMd.split("\n").slice(0, 40).join("\n") + (plan.lines > 40 ? pc.dim("\n…") : ""), "New AGENTS.md (preview)");
    const go = must(await p.confirm({ message: "Apply? Every changed file gets a .bak backup; `npx @subtlegrain/dotrules undo` reverts.", initialValue: true }));
    if (!go) return void p.cancel("Nothing written.");
  } else if (!f.yes) fail("No interactive terminal. Use `npx @subtlegrain/dotrules adopt --yes` or `--dry-run`.");

  const extra: ManifestEntry[] = plan.remove.map((r) => removeWithBackup(`${ROOT}/${r}`));
  // Files whose rules went into AGENTS.md may be replaced; any other existing file is asked about (or skipped under --yes).
  const merged = new Set(plan.sources.map((s) => s.path));
  const decide = async (item: PlanItem): Promise<Decision> => (merged.has(item.file.path) || f.force ? "write" : interactive ? askConflict(item) : "skip");
  const res = await applyPlan(items, { ...roots, decide, excludePath: env.isRepo ? env.excludePath : undefined, excludePrefix: repoPrefix(env), manifestFile: manifestPath(ROOT, HOME, false), extraEntries: extra });
  report(res, out);
  closing(
    `${plan.sources.length} rule file(s) merged into AGENTS.md; every tool now points at it.`,
    plan.conflicts.length ? `${plan.conflicts.length} contradiction(s) above: keep one side in AGENTS.md.` : "Nothing.",
    env.isRepo ? "Review `git diff`, then run `npx @subtlegrain/dotrules doctor`." : "Run `npx @subtlegrain/dotrules doctor`.",
  );
}

// ---------- other commands ----------

function cmdDoctor(f: Flags): void {
  const env = detectEnv(ROOT);
  const sections = doctor({ root: ROOT, home: HOME, env, stack: detectStack(ROOT) });
  console.log(`${pc.bold("dotrules doctor")} ${pc.dim(ROOT)}\n`);
  console.log(formatDoctor(sections, f.verbose));
  process.exitCode = counts(sections).fail ? 1 : 0;
}

function cmdContext(): void {
  const env = detectEnv(ROOT);
  console.log(`${pc.bold("Context X-ray")} ${pc.dim("what each agent loads before you type anything")}\n`);
  console.log(formatXray(xray({ root: ROOT, home: HOME, gitRoot: env.gitRoot })));
}

async function cmdSync(f: Flags): Promise<void> {
  if (f["install-hook"] && f["dry-run"]) console.log(`Would add a pre-commit hook running: ${HOOK_LINE}`);
  else if (f["install-hook"]) {
    const r = installHook(ROOT);
    console.log(r.installed ? `${pc.green("✔")} pre-commit hook installed at ${r.path}` : `${pc.yellow("▲")} hook not installed: ${r.reason}`);
    if (!f.check) return;
  }
  const { hasSource, items } = checkDrift(ROOT);
  if (!hasSource) {
    console.log("No AGENTS.md here, so there is nothing to sync. Run `npx @subtlegrain/dotrules` (2+ agents) or `npx @subtlegrain/dotrules adopt`.");
    return;
  }
  const bad = items.filter((i) => i.status === "drift" || i.status === "no-import");
  for (const i of items) console.log(`${i.status === "ok" ? pc.green("✔") : pc.yellow("▲")} ${i.message}`);
  if (f.check) {
    if (bad.length) console.log(pc.red(`\n${bad.length} file(s) drifted. Run: npx @subtlegrain/dotrules sync`));
    process.exitCode = bad.length ? 1 : 0;
    return;
  }
  if (!bad.length) return void console.log(pc.dim("\nEverything already points at AGENTS.md."));
  if (f["dry-run"]) return printDryRun(planAll(bad.map((b) => b.fix!), roots), [], []);
  const env = detectEnv(ROOT);
  const res = await applyPlan(planAll(bad.map((b) => b.fix!), roots), { ...roots, decide: async () => "write", excludePath: env.isRepo ? env.excludePath : undefined, excludePrefix: repoPrefix(env), manifestFile: manifestPath(ROOT, HOME, false) });
  report(res, console.log);
}

async function cmdUndo(f: Flags): Promise<void> {
  const file = manifestPath(ROOT, HOME, f.scope === "global");
  const m = readManifest(file);
  if (!m) return void console.log(`Nothing to undo here${f.scope === "global" ? " (global)" : ""}. (use --scope global to undo a global setup)`);
  console.log(`${pc.bold("Last run")} ${pc.dim(m.createdAt)}: ${m.entries.length} file change(s)${m.exclude ? `, ${m.exclude.lines.length} exclude line(s)` : ""}`);
  for (const e of m.entries) console.log(`  ${e.action === "created" ? "delete " : "restore"} ${e.path}`);
  if (f["dry-run"]) return void console.log(pc.dim("(dry run: nothing changed)"));
  if (!f.yes) {
    if (!isTTY) fail("No interactive terminal. Re-run with --yes to confirm.");
    const go = must(await p.confirm({ message: "Undo these changes? (files you edited since are left alone)", initialValue: false }));
    if (!go) return;
  }
  const r = undo(file)!;
  for (const x of r.reverted) console.log(`${pc.green("✔")} reverted ${x}`);
  for (const x of r.kept) console.log(`${pc.yellow("–")} kept ${x} ${pc.dim("(changed since, or backup missing)")}`);
}

async function cmdExplain(topic?: string): Promise<void> {
  if (topic) {
    if (!TOPICS[topic]) {
      console.log(`Unknown topic "${topic}".\n\n${topicList()}`);
      process.exitCode = 1;
      return;
    }
    return void console.log(formatTopic(topic));
  }
  if (!isTTY) return void console.log(`${pc.bold("dotrules explain")}: what each AI config file does, in plain English.\n\n${topicList()}`);
  p.intro(pc.bgCyan(pc.black(" dotrules explain ")));
  for (;;) {
    const id = must(
      await p.select<string>({ message: "What do you want to understand?", options: [...Object.entries(TOPICS).map(([k, t]) => ({ value: k, label: t.title })), { value: "__done", label: "Done" }] }),
    );
    if (id === "__done") break;
    p.log.message(formatTopic(id));
  }
  p.outro("Tip: `npx @subtlegrain/dotrules context` shows what your agents load right now.");
}

async function main(): Promise<void> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse();
  } catch (e) {
    fail(`${(e as Error).message}\nRun \`npx @subtlegrain/dotrules --help\` for options.`);
  }
  const { cmd, rest, f } = parsed;
  if (f.version) return void console.log(VERSION);
  if (f.help || cmd === "help") return void console.log(HELP);
  switch (cmd) {
    case "init":
      return cmdInit(f);
    case "adopt":
      return cmdAdopt(f);
    case "doctor":
      return cmdDoctor(f);
    case "context":
    case "xray":
      return cmdContext();
    case "sync":
      return cmdSync(f);
    case "undo":
      return cmdUndo(f);
    case "explain":
      return cmdExplain(rest[0]);
    default:
      fail(`Unknown command "${cmd}".\n\n${HELP}`);
  }
}

main().catch((e) => {
  console.error(pc.red(`npx @subtlegrain/dotrules crashed: ${(e as Error).stack ?? e}`));
  process.exit(1);
});
