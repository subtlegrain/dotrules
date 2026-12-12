import { verifyChain } from "./detect.js";
import { ASK_INFO, CODE_INFO, REVIEW_INFO } from "./templates/presets.js";
import { AGENT_LABELS, ASK_STYLES, type AgentId, CODE_STYLES, REVIEW_STYLES, type Stack, WORKFLOWS } from "./types.js";

/** The npx form every generated instruction uses (never a bare `dotrules`, which needs a global install). */
export const NPX = "npx --yes @subtlegrain/dotrules";

/** Agent ids as the CLI accepts them in --agents (windsurf is spelled devin for users). */
export const agentFlag = (a: AgentId) => (a === "windsurf" ? "devin" : a);
export const AGENT_FLAG_VALUES = (["claude", "codex", "gemini", "cursor", "copilot", "windsurf"] as AgentId[]).map(agentFlag);

/** How each tool runs a shell command, so the pasted prompt uses the right words. */
const HOW_TO_RUN: Record<AgentId, string> = {
  claude: "Use your Bash tool to run commands.",
  codex: "Run commands in your shell.",
  gemini: "Use your shell tool (run_shell_command) to run commands.",
  cursor: "Use Agent mode and run commands in the terminal.",
  copilot: "Use Copilot agent mode and run commands in the terminal.",
  windsurf: "Use Devin Desktop's agent and run commands in the terminal.",
};

export interface PromptInput {
  stack: Stack;
  /** Tools whose config already exists in the repo. */
  agentsInUse: AgentId[];
  /** Existing rule files with their own rules (adopt candidates). */
  existingRules: string[];
  /** Tailor for one tool; omit for a prompt that works in all six. */
  agent?: AgentId;
}

/** "surgical (touch only what the task needs) | balanced (...)": exact flag value first, plain English after. */
const opts = (values: string[], info: Record<string, { hint: string }>) => values.map((v) => `${v} (${info[v].hint})`).join(" | ");

export function buildPrompt(i: PromptInput): string {
  const c = i.stack.commands;
  const cmds = (["build", "lint", "typecheck", "test"] as const).filter((k) => c[k]).map((k) => `${k} \`${c[k]}\``);
  const chain = verifyChain(c);
  const inUse = i.agentsInUse.length ? i.agentsInUse.map((a) => AGENT_LABELS[a]).join(", ") : "none detected";
  const who = i.agent ? AGENT_LABELS[i.agent] : "any AI coding agent (Claude Code, Codex CLI, Gemini CLI, Cursor, GitHub Copilot, Devin Desktop)";
  const run = i.agent ? HOW_TO_RUN[i.agent] : "Run commands with your shell or terminal tool.";
  const suggested = [...new Set([...(i.agent ? [i.agent] : []), ...i.agentsInUse])].map(agentFlag);

  const lines = [
    `You are helping me set up AI agent rules for this repo with dotrules. This prompt is for ${who}.`,
    `${run} Do not write rule files by hand and do not install anything globally.`,
    "",
    "What dotrules detected (check it against the repo):",
    `- Stack: ${i.stack.labels.join(", ") || "not detected"}`,
    `- Commands: ${cmds.join(", ") || "none found in package files"}${chain ? `; "done" check: \`${chain}\`` : ""}`,
    `- AI tools already configured: ${inUse}`,
    `- Existing rule files: ${i.existingRules.join(", ") || "none"}`,
    "",
    "Step 1. Ask me these one at a time, in plain English, and wait for each answer:",
    `  1. How should you change code? ${opts(CODE_STYLES, CODE_INFO)}  -> --code`,
    `  2. How much review before \"done\"? ${opts(REVIEW_STYLES, REVIEW_INFO)}  -> --review`,
    `  3. When should you ask me questions? ${opts(ASK_STYLES, ASK_INFO)}  -> --ask`,
    `  4. Which AI tools do I use here${suggested.length ? ` (detected: ${suggested.join(",")})` : ""}? If 2 or more: same rules for all (independent), or builder/reviewer roles with handoff notes (roles)?  -> --agents, --workflow`,
    "Step 2. Read the repo's real conventions (package scripts, lint/format config, CONTRIBUTING, existing rule files). In 2-3 lines, tell me if anything contradicts my answers.",
    ...(i.existingRules.length
      ? [`Step 3. Existing rules were found, so first run \`${NPX} adopt --dry-run\`, show me what it would merge, and run \`${NPX} adopt --yes\` only if I agree.`]
      : ["Step 3. (No existing rules to merge; skip.)"]),
    `Step 4. Preview: run \`${NPX} init --yes --dry-run --agents <list> --code <value> --review <value> --ask <value> --workflow <value>\` and summarise the files it would write.`,
    "Step 5. After I say yes, run the same command without --dry-run. Existing files are skipped; add --force (it backs them up to .bak) only if I explicitly agree.",
    `Step 6. Run \`${NPX} doctor\`. Fix or report anything marked ✖, and tell me what each new file does in one line.`,
    "",
    "Valid flags and values (use exactly these; anything else is an error):",
    `  --agents    ${AGENT_FLAG_VALUES.join(",")}   (comma-separated, no spaces)`,
    `  --code      ${CODE_STYLES.join(" | ")}`,
    `  --review    ${REVIEW_STYLES.join(" | ")}`,
    `  --ask       ${ASK_STYLES.join(" | ")}`,
    `  --workflow  ${WORKFLOWS.join(" | ")}   (roles only with 2+ agents)`,
    "  --scope     project | stealth   (stealth keeps every AI file out of git; default project)",
    "  Optional:   --hide-attribution  --private | --public  --checklist  --no-guardrails",
    "Never edit generated bridge files by hand; rules live in AGENTS.md.",
  ];
  return `${lines.join("\n")}\n`;
}
