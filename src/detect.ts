import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentId, Commands, Stack } from "./types.js";

const read = (p: string): string | undefined => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

const has = (root: string, f: string) => existsSync(join(root, f));

type PM = NonNullable<Stack["packageManager"]>;

function nodePM(root: string, pkg: Record<string, unknown>): PM {
  const field = typeof pkg.packageManager === "string" ? pkg.packageManager.split("@")[0] : "";
  if (field === "pnpm" || field === "npm" || field === "yarn" || field === "bun") return field;
  if (has(root, "pnpm-lock.yaml")) return "pnpm";
  if (has(root, "yarn.lock")) return "yarn";
  if (has(root, "bun.lock") || has(root, "bun.lockb")) return "bun";
  return "npm";
}

/** How to run a package.json script with a given package manager. */
export function runScript(pm: PM, script: string): string {
  if (pm === "npm") return script === "test" ? "npm test" : `npm run ${script}`;
  return `${pm} ${script === "test" ? "test" : script}`;
}

const pick = (scripts: Record<string, string>, names: string[]) => names.find((n) => n in scripts);

function detectNode(root: string, stack: Stack): void {
  const raw = read(join(root, "package.json"));
  if (raw === undefined) return;
  let pkg: Record<string, unknown> = {};
  try {
    pkg = JSON.parse(raw);
  } catch {
    /* broken package.json: still a Node project */
  }
  const pm = nodePM(root, pkg);
  const scripts = (pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {}) as Record<string, string>;
  stack.packageManager = pm;
  stack.scripts = scripts;
  stack.labels.push(`Node (${pm})`);
  const c = stack.commands;
  c.install ??= `${pm} install`;
  const map: [keyof Commands, string[]][] = [
    ["build", ["build"]],
    ["lint", ["lint"]],
    ["typecheck", ["typecheck", "type-check", "check-types", "tsc", "types"]],
    ["test", ["test", "test:unit", "unit"]],
    ["format", ["format", "fmt"]],
  ];
  for (const [key, names] of map) {
    const s = pick(scripts, names);
    if (s && key !== "slow") c[key] ??= runScript(pm, s);
  }
  const slow = Object.keys(scripts).filter((s) => /e2e|playwright|cypress|integration|test:api/i.test(s));
  if (slow.length) c.slow = [...(c.slow ?? []), ...slow.map((s) => runScript(pm, s))];
}

function detectPython(root: string, stack: Stack): void {
  const py = read(join(root, "pyproject.toml"));
  if (py === undefined && !has(root, "requirements.txt")) return;
  const text = py ?? read(join(root, "requirements.txt")) ?? "";
  const uv = has(root, "uv.lock");
  const poetry = !uv && /\[tool\.poetry\]/.test(text);
  const run = uv ? "uv run " : poetry ? "poetry run " : "";
  stack.labels.push(`Python (${uv ? "uv" : poetry ? "poetry" : "pip"})`);
  const c = stack.commands;
  c.install ??= uv ? "uv sync" : poetry ? "poetry install" : "pip install -e .";
  const uses = (tool: string) => new RegExp(`\\b${tool}\\b`).test(text);
  if (uses("ruff")) c.lint ??= `${run}ruff check .`;
  if (uses("mypy")) c.typecheck ??= `${run}mypy .`;
  else if (uses("pyright")) c.typecheck ??= `${run}pyright`;
  if (uses("pytest")) c.test ??= `${run}pytest -q`;
  if (uses("ruff")) c.format ??= `${run}ruff format .`;
}

function detectRust(root: string, stack: Stack): void {
  if (!has(root, "Cargo.toml")) return;
  stack.labels.push("Rust (cargo)");
  const c = stack.commands;
  c.build ??= "cargo build";
  c.lint ??= "cargo clippy -- -D warnings";
  c.test ??= "cargo test";
  c.format ??= "cargo fmt";
}

function detectGo(root: string, stack: Stack): void {
  if (!has(root, "go.mod")) return;
  stack.labels.push("Go");
  const c = stack.commands;
  c.build ??= "go build ./...";
  c.lint ??= "go vet ./...";
  c.test ??= "go test ./...";
  c.format ??= "gofmt -l .";
}

export function detectStack(root: string): Stack {
  const stack: Stack = { labels: [], scripts: {}, commands: {} };
  detectNode(root, stack);
  detectPython(root, stack);
  detectRust(root, stack);
  detectGo(root, stack);
  return stack;
}

/** One chain to run before declaring work done, e.g. "pnpm lint && pnpm test". */
export function verifyChain(c: Commands): string | undefined {
  const steps = [c.lint, c.typecheck, c.build, c.test].filter((s): s is string => Boolean(s));
  return steps.length ? [...new Set(steps)].join(" && ") : undefined;
}

/** Agents whose config folders already exist, so the wizard can pre-select them. */
export function detectAgentsInUse(root: string): AgentId[] {
  const found: AgentId[] = [];
  if (has(root, "CLAUDE.md") || has(root, ".claude")) found.push("claude");
  if (has(root, "AGENTS.md")) found.push("codex");
  if (has(root, "GEMINI.md") || has(root, ".gemini")) found.push("gemini");
  if (has(root, ".cursor") || has(root, ".cursorrules")) found.push("cursor");
  if (has(root, ".github/copilot-instructions.md")) found.push("copilot");
  if (has(root, ".devin") || has(root, ".windsurf") || has(root, ".windsurfrules")) found.push("windsurf");
  return found;
}

// ---------- environment (git / gh) ----------

export interface RunResult {
  ok: boolean;
  out: string;
  missing: boolean;
}

/** Run a command safely: never throws, short timeout, no shell. */
export function run(cmd: string, args: string[], cwd?: string): RunResult {
  try {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "pipe"] });
    if (r.error) return { ok: false, out: String(r.error.message), missing: (r.error as NodeJS.ErrnoException).code === "ENOENT" };
    return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim(), missing: false };
  } catch (e) {
    return { ok: false, out: String(e), missing: true };
  }
}

export interface Env {
  git?: string;
  gh?: string;
  ghAuthed: boolean;
  ghUser?: string;
  isRepo: boolean;
  gitRoot?: string;
  excludePath?: string;
}

export function detectEnv(root: string): Env {
  const git = run("git", ["--version"]);
  const gh = run("gh", ["--version"]);
  const auth = gh.ok ? run("gh", ["auth", "status"]) : undefined;
  const top = git.ok ? run("git", ["rev-parse", "--show-toplevel"], root) : undefined;
  const isRepo = Boolean(top?.ok);
  const exclude = isRepo ? run("git", ["rev-parse", "--git-path", "info/exclude"], root) : undefined;
  const user = auth?.out.match(/account\s+(\S+)/)?.[1] ?? auth?.out.match(/as\s+(\S+)/)?.[1];
  return {
    git: git.ok ? git.out.replace(/^git version\s*/, "").split("\n")[0] : undefined,
    gh: gh.ok ? gh.out.match(/gh version\s+(\S+)/)?.[1] ?? "installed" : undefined,
    ghAuthed: Boolean(auth?.ok),
    ghUser: user,
    isRepo,
    gitRoot: isRepo ? top!.out.split("\n")[0] : undefined,
    excludePath: exclude?.ok ? resolve(root, exclude.out.split("\n")[0]) : undefined,
  };
}

export function ghInstallHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "brew install gh";
  if (platform === "win32") return "winget install --id GitHub.cli";
  return "sudo apt install gh   (Fedora: sudo dnf install gh)";
}

export function gitInstallHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "xcode-select --install   (or: brew install git)";
  if (platform === "win32") return "winget install --id Git.Git";
  return "sudo apt install git";
}
