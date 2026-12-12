import { describe, expect, it } from "vitest";
import { frontmatter } from "../src/context.js";
import { lintAll } from "../src/lint.js";
import { generate } from "../src/templates/index.js";
import { PRESETS, type Scope } from "../src/types.js";
import { answers, pnpmStack } from "./helpers.js";

const byPath = (files: { path: string; content: string }[]) => Object.fromEntries(files.map((f) => [f.path, f.content]));

describe("multi-agent project setup", () => {
  const { files, notes } = generate(answers(), pnpmStack);
  const f = byPath(files);

  it("AGENTS.md is the source; CLAUDE.md imports it on line 1", () => {
    expect(f["AGENTS.md"]).toContain("`pnpm lint && pnpm typecheck && pnpm build && pnpm test`");
    expect(f["CLAUDE.md"].split("\n")[0]).toBe("@AGENTS.md");
    // Claude-only rule lives in CLAUDE.md, not the shared file.
    expect(f["CLAUDE.md"]).toMatch(/subagents/);
    expect(f["AGENTS.md"]).not.toMatch(/subagents/);
  });

  it("Cursor .mdc has valid frontmatter with alwaysApply: true", () => {
    const mdc = f[".cursor/rules/project.mdc"];
    expect(mdc.startsWith("---\n")).toBe(true);
    expect(frontmatter(mdc)).toMatchObject({ alwaysApply: "true" });
    expect(mdc).toContain("@AGENTS.md");
  });

  it("Devin Desktop rule is always_on in .devin/rules; Copilot points at AGENTS.md", () => {
    expect(f[".windsurf/rules/project.md"]).toBeUndefined();
    expect(frontmatter(f[".devin/rules/project.md"]).trigger).toBe("always_on");
    expect(f[".github/copilot-instructions.md"]).toContain("AGENTS.md");
  });

  it("JSON files parse: gemini context, attribution, deny rules", () => {
    expect(JSON.parse(f[".gemini/settings.json"])).toEqual({ context: { fileName: "AGENTS.md" } });
    expect(JSON.parse(f[".claude/settings.local.json"])).toEqual({ attribution: { commit: "", pr: "" } });
    expect(JSON.parse(f[".claude/settings.json"]).permissions.deny).toContain("Read(./.env)");
  });

  it("local-only files are excluded from git; shared ones are not", () => {
    const ex = Object.fromEntries(files.map((x) => [x.path, x.exclude]));
    expect(ex[".claude/settings.local.json"]).toBe("/.claude/settings.local.json");
    expect(ex[".claude/checklist.md"]).toBe("/.claude/checklist.md");
    expect(ex["AGENTS.md"]).toBeUndefined();
  });

  it("private repo and attribution rules appear; tools without deny lists are reported", () => {
    expect(f["AGENTS.md"]).toMatch(/Private repo/);
    expect(f["AGENTS.md"]).toMatch(/Do not add AI attribution/);
    expect(notes.join()).toMatch(/codex, copilot, windsurf/);
  });
});

describe("single-agent setups", () => {
  it("Claude only: one standalone CLAUDE.md, no AGENTS.md", () => {
    const f = byPath(generate(answers({ agents: ["claude"] }), pnpmStack).files);
    expect(f["AGENTS.md"]).toBeUndefined();
    expect(f["CLAUDE.md"]).not.toContain("@AGENTS.md");
    expect(f["CLAUDE.md"]).toContain("pnpm test");
  });
  it("Gemini only: standalone GEMINI.md, no settings pointer", () => {
    const f = byPath(generate(answers({ agents: ["gemini"] }), pnpmStack).files);
    expect(f["GEMINI.md"]).toContain("pnpm test");
    expect(f[".gemini/settings.json"]).toBeUndefined();
  });
  it("Codex only still uses AGENTS.md", () => {
    expect(byPath(generate(answers({ agents: ["codex"] }), pnpmStack).files)["AGENTS.md"]).toBeDefined();
  });
});

describe("stealth and global", () => {
  it("stealth: Claude file moves into .claude/, every file is excluded", () => {
    const { files } = generate(answers({ scope: "stealth" }), pnpmStack);
    const f = byPath(files);
    expect(f[".claude/CLAUDE.md"].split("\n")[0]).toBe("@../AGENTS.md");
    expect(f["CLAUDE.md"]).toBeUndefined();
    for (const x of files) expect(x.exclude, x.path).toBeTruthy();
    expect(files.filter((x) => x.path.startsWith(".claude/")).every((x) => x.exclude === "/.claude/")).toBe(true);
  });
  it("global: home paths, no project commands", () => {
    const { files, notes } = generate(answers({ scope: "global" }), pnpmStack);
    expect(files.every((x) => x.base === "home")).toBe(true);
    expect(files.map((x) => x.path)).toEqual(expect.arrayContaining([".claude/CLAUDE.md", ".codex/AGENTS.md", ".gemini/GEMINI.md"]));
    expect(byPath(files)[".claude/CLAUDE.md"]).not.toContain("pnpm test");
    expect(notes.join()).toMatch(/Cursor Settings/);
  });
});

describe("line-count discipline and self-lint (worst case: everything on)", () => {
  for (const preset of PRESETS)
    for (const scope of ["project", "stealth", "global"] as Scope[])
      for (const agents of [["claude"], ["cursor"], ["windsurf"], ["claude", "codex", "gemini", "cursor", "copilot", "windsurf"]] as const) {
        it(`${preset}/${scope}/${agents.join("+")}`, () => {
          const { files } = generate(answers({ preset, scope, agents: [...agents] }), pnpmStack);
          for (const x of files) expect(x.content.split("\n").length, x.path).toBeLessThanOrEqual(80);
          // Global files each belong to a different tool; project files all reach the same agents.
          const md = files.filter((x) => x.kind === "text").map((x) => ({ display: x.path, text: x.content, scope: "project" as const, agents: scope === "global" ? [x.path] : undefined }));
          const bad = lintAll(md, pnpmStack).filter((r) => r.level !== "pass");
          expect(bad, JSON.stringify(bad)).toEqual([]);
        });
      }
});
