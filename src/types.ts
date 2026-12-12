export type AgentId = "claude" | "codex" | "gemini" | "cursor" | "copilot" | "windsurf";
export type Scope = "project" | "global" | "stealth";
export type Preset = "shipping" | "learning" | "production";
export type HygieneId = "concise" | "targeted" | "delegate" | "quietLogs" | "noSlowTests" | "secrets";
export type Visibility = "private" | "public" | "unknown";

export const AGENTS: AgentId[] = ["claude", "codex", "gemini", "cursor", "copilot", "windsurf"];
export const PRESETS: Preset[] = ["shipping", "learning", "production"];

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex CLI / Universal (AGENTS.md)",
  gemini: "Gemini CLI",
  cursor: "Cursor",
  copilot: "GitHub Copilot",
  windsurf: "Devin Desktop (Windsurf)",
};

export interface Commands {
  install?: string;
  build?: string;
  lint?: string;
  typecheck?: string;
  test?: string;
  format?: string;
  /** Slow suites (e2e/integration) that must never run automatically. */
  slow?: string[];
}

export interface Stack {
  /** Human labels, e.g. "Node (pnpm)", "Python (uv)". */
  labels: string[];
  packageManager?: "pnpm" | "npm" | "yarn" | "bun";
  /** package.json scripts, if any. */
  scripts: Record<string, string>;
  commands: Commands;
}

export interface Answers {
  scope: Scope;
  agents: AgentId[];
  preset: Preset;
  hygiene: HygieneId[];
  hideAttribution: boolean;
  visibility: Visibility;
  checklist: boolean;
  /** Enforce secret rules with each tool's own deny/ignore settings. */
  guardrails: boolean;
}

/**
 * text: whole-file content.
 * json: deep-merged into an existing JSON file (other keys kept).
 * lines: unique lines appended to an existing line-based file (ignore files).
 */
export type FileKind = "text" | "json" | "lines";

export interface GenFile {
  /** Path relative to `base` (project root or home dir). POSIX separators. */
  path: string;
  base: "project" | "home";
  kind: FileKind;
  content: string;
  description: string;
  /** Pattern to add to .git/info/exclude (e.g. "/.claude/"). */
  exclude?: string;
  /** True when this rule is enforced by the tool, not only requested. */
  enforced?: boolean;
}
