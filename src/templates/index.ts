import type { AgentId, Answers, GenFile, Stack } from "../types.js";
import { HYGIENE } from "./presets.js";
import { BRIDGE_MARKER, SOURCE_MARKER, rulesBody } from "./shared.js";

export interface Generated {
  files: GenFile[];
  /** Plain-English notes for things a file cannot do (e.g. Cursor global rules live in the app). */
  notes: string[];
}

const join = (lines: string[]) => `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;

/** AGENTS.md is the shared source when 2+ agents are picked, or Codex/universal is picked. */
export function usesSharedSource(agents: AgentId[]): boolean {
  return agents.length >= 2 || agents.includes("codex");
}

// ---------- bridges (thin pointers to AGENTS.md) ----------

export function claudeBridge(stealth: boolean, extra: string[] = []): string {
  const ref = stealth ? "@../AGENTS.md" : "@AGENTS.md";
  const lines = [ref, "", "<!-- Claude Code skips AGENTS.md whenever a CLAUDE.md exists: the line above imports the shared rules. Claude-only rules go below. -->"];
  if (extra.length) lines.push("", "## Claude Code only", ...extra.map((r) => `- ${r}`));
  return join(lines);
}

export const cursorBridge = () =>
  join([
    "---",
    "description: Shared project rules (points at AGENTS.md)",
    "alwaysApply: true",
    "---",
    "",
    "Follow every rule in @AGENTS.md at the repo root. It is the single source of truth for commands, workflow and safety rules.",
    "",
    BRIDGE_MARKER,
  ]);

export const copilotBridge = () =>
  join([
    "# Copilot instructions",
    "",
    "Read and follow `AGENTS.md` at the repo root before any change. It is the single source of truth for commands, workflow and safety rules.",
    "",
    BRIDGE_MARKER,
  ]);

export const windsurfBridge = () =>
  join([
    "---",
    "trigger: always_on",
    "---",
    "",
    "Follow every rule in `AGENTS.md` at the repo root. It is the single source of truth for commands, workflow and safety rules.",
    "",
    BRIDGE_MARKER,
  ]);

export const geminiSettings = () => `${JSON.stringify({ context: { fileName: "AGENTS.md" } }, null, 2)}\n`;

// ---------- main generator ----------

function claudeOnlyRules(a: Answers): string[] {
  const r: string[] = [];
  if (a.hygiene.includes("delegate")) r.push(HYGIENE.delegate.rule);
  if (a.checklist && a.scope !== "global") r.push("Track phases in `.claude/checklist.md` (local only); tick items as you finish them.");
  return r;
}

export const CHECKLIST = join([
  "# Checklist (local only, excluded from git)",
  "",
  "## Phase 1: Plan",
  "- [ ] Agree on a 3-5 bullet plan",
  "",
  "## Phase 2: Build",
  "- [ ] Smallest working version",
  "- [ ] Tests pass locally",
  "",
  "## Phase 3: Ship",
  "- [ ] Review (1 round, P0/P1 only)",
  "- [ ] PR opened / merged",
]);

export const DENY_PROJECT = ["Read(./.env)", "Read(./.env.*)", "Read(./secrets/**)"];
export const DENY_GLOBAL = ["Read(**/.env)", "Read(**/.env.*)"];
export const IGNORE_LINES = [".env", ".env.*", "secrets/"];

export function generate(a: Answers, stack: Stack): Generated {
  return a.scope === "global" ? generateGlobal(a, stack) : generateProject(a, stack);
}

function generateProject(a: Answers, stack: Stack): Generated {
  const files: GenFile[] = [];
  const notes: string[] = [];
  const stealth = a.scope === "stealth";
  const ex = (p: string) => (stealth ? `/${p}` : undefined);
  const add = (f: Omit<GenFile, "base" | "kind"> & Partial<Pick<GenFile, "kind">>) => files.push({ base: "project", kind: "text", ...f });
  const has = (id: AgentId) => a.agents.includes(id);
  const shared = usesSharedSource(a.agents);
  const claudePath = stealth ? ".claude/CLAUDE.md" : "CLAUDE.md";

  const full = (claude: boolean) => (title: string) => join([`# ${title}`, "", ...rulesBody(a, stack, { claude, global: false })]);

  if (shared) {
    add({
      path: "AGENTS.md",
      content: join([
        "# Agent rules",
        "",
        "Single source of truth for every AI coding agent in this repo. Tool-specific files only point here.",
        "",
        ...rulesBody(a, stack, { claude: false, global: false, roles: a.workflow === "roles" && a.agents.length >= 2 }),
        "",
        SOURCE_MARKER,
      ]),
      description: "Shared rules every agent follows (commands, workflow, safety). Edit this one file.",
      exclude: ex("AGENTS.md"),
    });
    if (has("claude"))
      add({ path: claudePath, content: claudeBridge(stealth, claudeOnlyRules(a)), description: "Claude Code entry: imports AGENTS.md, then Claude-only rules." });
    if (has("gemini"))
      add({ path: ".gemini/settings.json", kind: "json", content: geminiSettings(), description: "Tells Gemini CLI to load AGENTS.md instead of GEMINI.md.", exclude: ex(".gemini/settings.json") });
    if (has("cursor"))
      add({ path: ".cursor/rules/project.mdc", content: cursorBridge(), description: "Cursor always-on rule that points at AGENTS.md.", exclude: ex(".cursor/rules/project.mdc") });
    if (has("copilot"))
      add({ path: ".github/copilot-instructions.md", content: copilotBridge(), description: "Copilot instructions that point at AGENTS.md.", exclude: ex(".github/copilot-instructions.md") });
    if (has("windsurf"))
      add({ path: ".devin/rules/project.md", content: windsurfBridge(), description: "Devin Desktop (Windsurf) always-on rule that points at AGENTS.md.", exclude: ex(".devin/rules/project.md") });
  } else {
    const only = a.agents[0];
    if (only === "claude") add({ path: claudePath, content: full(true)("Project rules for Claude Code"), description: "All rules for Claude Code (single-agent setup)." });
    if (only === "gemini") add({ path: "GEMINI.md", content: full(false)("Project rules for Gemini CLI"), description: "All rules for Gemini CLI (single-agent setup).", exclude: ex("GEMINI.md") });
    if (only === "cursor")
      add({
        path: ".cursor/rules/project.mdc",
        content: join(["---", "description: Project rules for AI agents", "alwaysApply: true", "---", "", ...rulesBody(a, stack, { claude: false, global: false })]),
        description: "All rules for Cursor as one always-on rule.",
        exclude: ex(".cursor/rules/project.mdc"),
      });
    if (only === "copilot")
      add({ path: ".github/copilot-instructions.md", content: full(false)("Copilot instructions"), description: "All rules for GitHub Copilot.", exclude: ex(".github/copilot-instructions.md") });
    if (only === "windsurf")
      add({
        path: ".devin/rules/project.md",
        content: join(["---", "trigger: always_on", "---", "", ...rulesBody(a, stack, { claude: false, global: false })]),
        description: "All rules for Devin Desktop (Windsurf) as one always-on rule.",
        exclude: ex(".devin/rules/project.md"),
      });
  }

  if (has("claude")) {
    if (a.hideAttribution)
      add({
        path: ".claude/settings.local.json",
        kind: "json",
        content: `${JSON.stringify({ attribution: { commit: "", pr: "" } }, null, 2)}\n`,
        description: "Hides Claude's Co-Authored-By / PR footer for you only (local, excluded from git).",
        exclude: "/.claude/settings.local.json",
        enforced: true,
      });
    if (a.checklist)
      add({ path: ".claude/checklist.md", content: CHECKLIST, description: "Local phase-by-phase checklist (excluded from git).", exclude: "/.claude/checklist.md" });
  }

  if (a.guardrails && a.hygiene.includes("secrets")) {
    if (has("claude"))
      add({
        path: ".claude/settings.json",
        kind: "json",
        content: `${JSON.stringify({ permissions: { deny: DENY_PROJECT } }, null, 2)}\n`,
        description: "Blocks Claude Code from reading .env and secrets/ (enforced, not just asked).",
        enforced: true,
      });
    if (has("cursor")) add({ path: ".cursorignore", kind: "lines", content: join(IGNORE_LINES), description: "Hides .env and secrets/ from Cursor's AI.", exclude: ex(".cursorignore"), enforced: true });
    if (has("gemini")) add({ path: ".geminiignore", kind: "lines", content: join(IGNORE_LINES), description: "Hides .env and secrets/ from Gemini CLI.", exclude: ex(".geminiignore"), enforced: true });
    const requested = a.agents.filter((x) => x === "codex" || x === "copilot" || x === "windsurf");
    if (requested.length) notes.push(`Secret rules are requested (not enforced) for: ${requested.join(", ")}. Those tools have no per-repo file deny list.`);
  }

  if (stealth) {
    // Everything under .claude/ is local in stealth mode: one pattern covers it.
    for (const f of files) if (f.path.startsWith(".claude/")) f.exclude = "/.claude/";
    if (has("claude") && !shared) notes.push("Stealth: Claude reads .claude/CLAUDE.md, which is excluded from git.");
  }
  return { files, notes };
}

function generateGlobal(a: Answers, stack: Stack): Generated {
  const files: GenFile[] = [];
  const notes: string[] = [];
  const body = (claude: boolean) => join(["# Personal rules for AI coding agents (all projects)", "", ...rulesBody(a, stack, { claude, global: true })]);
  const add = (path: string, content: string, description: string, kind: GenFile["kind"] = "text", enforced = false) =>
    files.push({ path, base: "home", kind, content, description, enforced });

  if (a.agents.includes("claude")) {
    add(".claude/CLAUDE.md", body(true), "Your personal Claude Code rules, loaded in every project.");
    const settings: Record<string, unknown> = {};
    if (a.hideAttribution) settings.attribution = { commit: "", pr: "" };
    if (a.guardrails && a.hygiene.includes("secrets")) settings.permissions = { deny: DENY_GLOBAL };
    if (Object.keys(settings).length)
      add(".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`, "Global Claude Code settings (attribution / secret deny rules).", "json", true);
  }
  if (a.agents.includes("codex")) add(".codex/AGENTS.md", body(false), "Your personal Codex CLI rules, loaded in every project.");
  if (a.agents.includes("gemini")) add(".gemini/GEMINI.md", body(false), "Your personal Gemini CLI rules, loaded in every project.");
  if (a.agents.includes("windsurf")) add(".codeium/windsurf/memories/global_rules.md", body(false), "Your personal Devin Desktop (Windsurf) global rules (keep under ~6,000 characters).");
  if (a.agents.includes("cursor")) notes.push("Cursor global rules live in the app: Cursor Settings → Rules → User Rules. Paste the rules from your CLAUDE.md/AGENTS.md there.");
  if (a.agents.includes("copilot")) notes.push("Copilot personal instructions live on github.com (Copilot settings → Personal instructions) or in VS Code settings, not in a file.");
  return { files, notes };
}
