import { verifyChain } from "../detect.js";
import type { Answers, Stack } from "../types.js";
import { ASK_INFO, CODE_INFO, HANDOFF_RULES, HYGIENE, HYGIENE_ORDER, REVIEW_INFO, styleLabel } from "./presets.js";

/** Last line of AGENTS.md: tells humans (and doctor) this is the shared source. */
export const SOURCE_MARKER = "<!-- dotrules: shared source of truth. Tool files point here; check with `npx @subtlegrain/dotrules sync --check`. -->";
/** Last line of every thin bridge file, so sync knows it may safely regenerate it. */
export const BRIDGE_MARKER = "<!-- dotrules:bridge (generated; edit AGENTS.md instead) -->";

const bullet = (s: string) => `- ${s}`;

export function commandLines(stack: Stack): string[] {
  const c = stack.commands;
  const rows: [string, string | undefined][] = [
    ["Install", c.install],
    ["Build", c.build],
    ["Lint", c.lint],
    ["Typecheck", c.typecheck],
    ["Test", c.test],
    ["Format", c.format],
  ];
  const lines = rows.filter(([, v]) => v).map(([k, v]) => bullet(`${k}: \`${v}\``));
  if (c.slow?.length) lines.push(bullet(`Slow suites (only when asked): ${c.slow.map((s) => `\`${s}\``).join(", ")}`));
  const chain = verifyChain(c);
  if (chain) lines.push(bullet(`Before saying "done", run: \`${chain}\``));
  return lines;
}

export interface BodyOptions {
  /** Include Claude Code-only rules (subagents, checklist). */
  claude: boolean;
  /** Global/personal file: no project section. */
  global: boolean;
  /** Add the builder/reviewer handoff section (shared AGENTS.md only). */
  roles?: boolean;
}

/** The rule body shared by AGENTS.md and every standalone tool file. */
export function rulesBody(a: Answers, stack: Stack, o: BodyOptions): string[] {
  const out: string[] = [];
  if (!o.global) {
    out.push("## Project");
    out.push(bullet(stack.labels.length ? `Stack: ${stack.labels.join(", ")}` : "Stack: not detected; ask before assuming tools."));
    const cmds = commandLines(stack);
    if (cmds.length) out.push("", "## Commands (use these exact commands; never guess)", ...cmds);
    out.push("");
  }

  const { code, review, ask } = a.style;
  const working = [...CODE_INFO[code].rules, ...REVIEW_INFO[review].rules, ...ASK_INFO[ask].rules];
  out.push(`## Working style (${styleLabel(a.style)})`, ...working.map(bullet), "");
  if (o.roles) out.push("## Multi-agent handoff", ...HANDOFF_RULES.map(bullet), "");

  const hyg = HYGIENE_ORDER.filter((h) => a.hygiene.includes(h) && (o.claude || !HYGIENE[h].claudeOnly));
  if (hyg.length) out.push("## Token & output hygiene", ...hyg.map((h) => bullet(HYGIENE[h].rule)), "");

  const git: string[] = [];
  if (a.visibility === "private") {
    git.push("Private repo: GitHub Actions minutes are limited. Verify locally before pushing; do not wait on or re-run CI to test ideas.");
  }
  if (a.hideAttribution) git.push("Do not add AI attribution (Co-Authored-By trailers, \"Generated with\" footers) to commits or PRs.");
  git.push("Use `gh` for GitHub work (PRs, issues, checks). Ask before force-pushing or rewriting shared history.");
  out.push("## Git & GitHub", ...git.map(bullet));

  if (o.claude && a.checklist && !o.global) {
    out.push("", "## Progress", bullet("Track phases in `.claude/checklist.md` (local only); tick items as you finish them."));
  }
  return out;
}
