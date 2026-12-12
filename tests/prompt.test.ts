import { describe, expect, it } from "vitest";
import { AGENT_FLAG_VALUES, buildPrompt } from "../src/prompt.js";
import { ASK_STYLES, CODE_STYLES, REVIEW_STYLES, WORKFLOWS } from "../src/types.js";
import { pnpmStack } from "./helpers.js";

const base = { stack: pnpmStack, agentsInUse: [], existingRules: [] };

describe("dotrules prompt", () => {
  const text = buildPrompt(base);

  it("lists every exact flag and value, from the same constants the CLI validates", () => {
    expect(text).toContain(`--code      ${CODE_STYLES.join(" | ")}`);
    expect(text).toContain(`--review    ${REVIEW_STYLES.join(" | ")}`);
    expect(text).toContain(`--ask       ${ASK_STYLES.join(" | ")}`);
    expect(text).toContain(`--workflow  ${WORKFLOWS.join(" | ")}`);
    expect(text).toContain(`--agents    ${AGENT_FLAG_VALUES.join(",")}`);
    expect(AGENT_FLAG_VALUES).toEqual(["claude", "codex", "gemini", "cursor", "copilot", "devin"]);
  });

  it("is tool-agnostic by default and names all six agents", () => {
    for (const t of ["Claude Code", "Codex CLI", "Gemini CLI", "Cursor", "GitHub Copilot", "Devin Desktop"]) expect(text).toContain(t);
  });

  it("uses the repo's real commands and the scoped npx package; dry-run before writing, doctor after", () => {
    expect(text).toContain("`pnpm lint && pnpm typecheck && pnpm build && pnpm test`");
    expect(text).toMatch(/npx --yes @subtlegrain\/dotrules init --yes --dry-run/);
    expect(text).toMatch(/npx --yes @subtlegrain\/dotrules doctor/);
    expect(text).not.toMatch(/(^|[^/])dotrules (init|doctor|adopt)/m);
    expect(text).toMatch(/--force .* only if I explicitly agree/);
  });

  it("tailors to one agent and pre-fills detected tools", () => {
    const t = buildPrompt({ ...base, agent: "claude", agentsInUse: ["cursor", "windsurf"] });
    expect(t).toContain("This prompt is for Claude Code.");
    expect(t).toContain("Bash tool");
    expect(t).toContain("detected: claude,cursor,devin");
  });

  it("offers adopt first only when existing rules were found", () => {
    expect(text).not.toContain("adopt --dry-run");
    expect(buildPrompt({ ...base, existingRules: ["CLAUDE.md"] })).toContain("adopt --dry-run");
  });

  it("stays short enough to paste", () => {
    expect(text.split("\n").length).toBeLessThanOrEqual(35);
  });
});
