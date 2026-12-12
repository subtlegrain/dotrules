import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planAdopt } from "../src/adopt.js";
import { findImports, xray } from "../src/context.js";
import { checkDrift } from "../src/sync.js";
import { copilotBridge, cursorBridge } from "../src/templates/index.js";
import { pnpmStack, tmp } from "./helpers.js";

const get = (ctxs: ReturnType<typeof xray>, a: string) => ctxs.find((c) => c.agent === a)!;

describe("context x-ray", () => {
  it("Claude: global first, then project, then imports; tokens counted", () => {
    const home = tmp({ ".claude/CLAUDE.md": "- global\n" });
    const root = tmp({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "- shared\n" });
    const c = get(xray({ root, home }), "claude");
    expect(c.files.map((f) => f.display)).toEqual(["~/.claude/CLAUDE.md", "CLAUDE.md", "AGENTS.md"]);
    expect(c.files[2].via).toBe("CLAUDE.md");
    expect(c.alwaysTokens).toBeGreaterThan(0);
  });
  it("CLAUDE.md without @AGENTS.md: AGENTS.md is ignored and flagged (also for CLAUDE.local.md)", () => {
    for (const f of ["CLAUDE.md", "CLAUDE.local.md"]) {
      const c = get(xray({ root: tmp({ [f]: "- x\n", "AGENTS.md": "- y\n" }), home: tmp() }), "claude");
      expect(c.files.map((x) => x.display)).toEqual([f]);
      expect(c.warnings.join()).toMatch(/silently ignores AGENTS.md/);
    }
  });
  it("no project CLAUDE.md: Claude Code reads AGENTS.md natively, after the global file", () => {
    const home = tmp({ ".claude/CLAUDE.md": "- g\n" });
    const c = get(xray({ root: tmp({ "AGENTS.md": "- y\n" }), home }), "claude");
    expect(c.files.map((x) => x.display)).toEqual(["~/.claude/CLAUDE.md", "AGENTS.md"]);
    expect(c.warnings).toEqual([]);
  });
  it("every native AGENTS.md reader lists it when it exists", () => {
    const ctx = xray({ root: tmp({ "AGENTS.md": "- y\n" }), home: tmp() });
    for (const a of ["claude", "codex", "cursor", "copilot", "windsurf"]) expect(get(ctx, a).files.map((x) => x.display), a).toEqual(["AGENTS.md"]);
    expect(get(ctx, "gemini").files).toEqual([]);
  });
  it("warns when the Devin/Windsurf global rules file passes 6,000 chars", () => {
    const home = tmp({ ".codeium/windsurf/memories/global_rules.md": "x".repeat(6_100) });
    expect(get(xray({ root: tmp(), home }), "windsurf").warnings.join()).toMatch(/global rules past 6,000 chars/);
  });
  it("Codex prefers AGENTS.override.md; Gemini follows context.fileName", () => {
    const root = tmp({ "AGENTS.md": "a", "AGENTS.override.md": "b", ".gemini/settings.json": '{"context":{"fileName":"AGENTS.md"}}' });
    const ctx = xray({ root, home: tmp() });
    expect(get(ctx, "codex").files.map((f) => f.display)).toEqual(["AGENTS.override.md"]);
    expect(get(ctx, "gemini").files.map((f) => f.display)).toEqual(["AGENTS.md"]);
  });
  it("Cursor: alwaysApply vs conditional rules", () => {
    const root = tmp({ ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\nx", ".cursor/rules/b.mdc": "---\nglobs: src/**\nalwaysApply: false\n---\ny" });
    expect(get(xray({ root, home: tmp() }), "cursor").files.map((f) => f.mode)).toEqual(["always", "conditional"]);
  });
  it("project files show relative paths even when the project is inside the home folder", () => {
    const home = tmp({ "proj/AGENTS.md": "- y\n" });
    expect(get(xray({ root: join(home, "proj"), home }), "codex").files[0].display).toBe("AGENTS.md");
  });
  it("imports ignore code spans, fences and emails", () => {
    expect(findImports("see @docs/a.md\n`@b.md`\n```\n@c.md\n```\nmail me@x.com")).toEqual(["docs/a.md"]);
  });
});

describe("Devin Desktop (Windsurf)", () => {
  it("context reads .devin/rules and the legacy .windsurf/rules, and warns past 12,000 chars", () => {
    const root = tmp({ ".devin/rules/a.md": `---\ntrigger: always_on\n---\n${"x".repeat(12_500)}`, ".windsurf/rules/b.md": "---\ntrigger: always_on\n---\nold" });
    const w = get(xray({ root, home: tmp() }), "windsurf");
    expect(w.files.map((f) => f.display)).toEqual([".devin/rules/a.md", ".windsurf/rules/b.md"]);
    expect(w.warnings.join()).toMatch(/\.devin\/rules\/a\.md is [\d,]+ chars: .*workspace rules past 12,000/);
  });
  it("adopt merges .windsurf rules and .windsurfrules into AGENTS.md and bridges to .devin/rules", () => {
    const root = tmp({ ".windsurfrules": "- Prefer small PRs over big ones\n", ".windsurf/rules/project.md": "---\ntrigger: always_on\n---\n- Use tabs for Makefiles only\n" });
    const plan = planAdopt(root, pnpmStack);
    expect(plan.agentsMd).toContain("small PRs");
    expect(plan.agentsMd).toContain("tabs for Makefiles");
    expect(plan.remove.sort()).toEqual([".windsurf/rules/project.md", ".windsurfrules"]);
    expect(plan.files.map((f) => f.path)).toContain(".devin/rules/project.md");
  });
});

describe("sync --check", () => {
  it("detects hand-edited bridges and a CLAUDE.md that lost its import", () => {
    const root = tmp({ "AGENTS.md": "- x\n", "CLAUDE.md": "- own rules\n", ".cursor/rules/project.mdc": cursorBridge(), ".github/copilot-instructions.md": `${copilotBridge()}- extra\n` });
    const items = checkDrift(root).items;
    const st = Object.fromEntries(items.map((i) => [i.path, i.status]));
    expect(st).toEqual({ "CLAUDE.md": "no-import", ".cursor/rules/project.mdc": "ok", ".github/copilot-instructions.md": "drift" });
    expect(items.find((i) => i.path === "CLAUDE.md")!.fix!.content.startsWith("@AGENTS.md\n")).toBe(true);
  });
  it("no AGENTS.md: nothing to sync", () => {
    expect(checkDrift(tmp()).hasSource).toBe(false);
  });
});

describe("adopt", () => {
  it("merges files by heading, drops duplicates, flags contradictions, plans bridges", () => {
    const root = tmp({
      "CLAUDE.md": "# Proj\n\n## Style\n- Always use strict mode\n- Use named exports\n",
      ".cursorrules": "## Style\n- Always use strict mode.\n- Never use named exports\n",
      ".github/copilot-instructions.md": "- Run `npm install`\n",
    });
    writeFileSync(join(root, "package.json"), "{}");
    const plan = planAdopt(root, pnpmStack);
    expect(plan.agentsMd.match(/strict mode/g)).toHaveLength(1);
    expect(plan.agentsMd).toContain("## Style");
    expect(plan.conflicts.join()).toMatch(/named exports/);
    expect(plan.remove).toEqual([".cursorrules"]);
    expect(plan.files.map((f) => f.path)).toEqual(expect.arrayContaining(["AGENTS.md", "CLAUDE.md", ".cursor/rules/project.mdc", ".github/copilot-instructions.md"]));
    expect(plan.files.find((f) => f.path === "CLAUDE.md")!.content.startsWith("@AGENTS.md")).toBe(true);
  });
  it("flags prefer-vs-never contradictions", () => {
    const plan = planAdopt(tmp({ "CLAUDE.md": "- Prefer named exports\n", ".cursorrules": "- Never use named exports\n" }), pnpmStack);
    expect(plan.conflicts.join()).toMatch(/Prefer named exports.*Never use named exports/);
  });
  it("never truncates long rule sets", () => {
    const long = Array.from({ length: 120 }, (_, i) => `- Rule number ${i} about module ${i}`).join("\n");
    expect(planAdopt(tmp({ "CLAUDE.md": long }), pnpmStack).agentsMd).toContain("Rule number 119");
  });
});
