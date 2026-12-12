import { describe, expect, it } from "vitest";
import { frontmatter } from "../src/context.js";
import { checkConflicts, lintAll } from "../src/lint.js";
import { ASK_INFO, CODE_INFO, PRESETS_INFO, REVIEW_INFO, styleLabel } from "../src/templates/presets.js";
import { generate } from "../src/templates/index.js";
import { ASK_STYLES, CODE_STYLES, PRESETS, REVIEW_STYLES, type Scope, WORKFLOWS } from "../src/types.js";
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
          const { files } = generate(answers({ preset, style: PRESETS_INFO[preset].style, scope, agents: [...agents], workflow: agents.length > 1 ? "roles" : "independent" }), pnpmStack);
          for (const x of files) expect(x.content.split("\n").length, x.path).toBeLessThanOrEqual(80);
          // Global files each belong to a different tool; project files all reach the same agents.
          const md = files.filter((x) => x.kind === "text").map((x) => ({ display: x.path, text: x.content, scope: "project" as const, agents: scope === "global" ? [x.path] : undefined }));
          const bad = lintAll(md, pnpmStack).filter((r) => r.level !== "pass");
          expect(bad, JSON.stringify(bad)).toEqual([]);
        });
      }
});

describe("working-style combinations (all 27 x both workflows)", () => {
  const all = ["claude", "codex", "gemini", "cursor", "copilot", "windsurf"] as const;
  for (const code of CODE_STYLES)
    for (const review of REVIEW_STYLES)
      for (const ask of ASK_STYLES)
        it(`${code}/${review}/${ask}`, () => {
          for (const workflow of WORKFLOWS) {
            const a = answers({ style: { code, review, ask }, workflow, agents: [...all] });
            const agentsMd = generate(a, pnpmStack).files.find((f) => f.path === "AGENTS.md")!.content;
            expect(agentsMd.split("\n").length).toBeLessThanOrEqual(80);
            for (const r of [...CODE_INFO[code].rules, ...REVIEW_INFO[review].rules, ...ASK_INFO[ask].rules]) expect(agentsMd).toContain(r);
            expect(agentsMd.includes("## Multi-agent handoff")).toBe(workflow === "roles");
            const md = [{ display: "AGENTS.md", text: agentsMd, scope: "project" as const }];
            expect(lintAll(md, pnpmStack).filter((x) => x.level !== "pass")).toEqual([]);
          }
        });

  it("presets are exact style combinations and label themselves; custom mixes say custom", () => {
    expect(PRESETS_INFO.shipping.style).toEqual({ code: "surgical", review: "gate", ask: "upfront" });
    expect(styleLabel(PRESETS_INFO.production.style)).toBe("Team / Strict Production");
    expect(styleLabel({ code: "explore", review: "strict", ask: "upfront" })).toBe("custom");
  });

  it("handoff rules: builder/reviewer, handoff note, no undoing others' work; only with 2+ agents", () => {
    const md = generate(answers({ workflow: "roles", agents: ["claude", "cursor"] }), pnpmStack).files.find((f) => f.path === "AGENTS.md")!.content;
    expect(md).toMatch(/builder agent implements; the reviewer agent/);
    expect(md).toMatch(/handoff note: files touched, checks run/);
    expect(md).toMatch(/Never revert, reformat or rewrite another agent's changes/);
    const solo = generate(answers({ workflow: "roles", agents: ["codex"] }), pnpmStack).files.find((f) => f.path === "AGENTS.md")!.content;
    expect(solo).not.toContain("Multi-agent handoff");
  });

  it("check-in and ask-when-blocked styles carry their global-override lines (no doctor conflict)", () => {
    const g = { display: "~/.claude/CLAUDE.md", scope: "global" as const, text: "- Propose a 3-5 bullet plan first and wait for my yes.\n- End every update with 3 lines: What works now / Needs decision / Next step\n" };
    for (const ask of ["checkin", "blocked"] as const) {
      const md = generate(answers({ style: { code: "balanced", review: "gate", ask } }), pnpmStack).files.find((f) => f.path === "AGENTS.md")!.content;
      expect(checkConflicts([g, { display: "AGENTS.md", scope: "project", text: md }])).toEqual([]);
      expect(checkConflicts([g, { display: "AGENTS.md", scope: "project", text: md.replace(/.*overrides.*\n/g, "") }])).toHaveLength(1);
    }
  });
});
