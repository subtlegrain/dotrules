import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { doctor } from "../src/doctor.js";
import { checkBloat, checkCommands, checkConflicts, checkDuplicates, checkSecrets, checkVague } from "../src/lint.js";
import { OVERRIDE_LINE } from "../src/templates/presets.js";
import type { Env } from "../src/detect.js";
import { pnpmStack, tmp } from "./helpers.js";

const P = (text: string, display = "AGENTS.md") => ({ display, text, scope: "project" as const });
const G = (text: string) => ({ display: "~/.claude/CLAUDE.md", text, scope: "global" as const });

describe("lint rules", () => {
  it("bloat: >150 lines fails, short passes", () => {
    expect(checkBloat([P("- x\n".repeat(160))])[0].level).toBe("fail");
    expect(checkBloat([P("- x\n")])[0].level).toBe("pass");
  });
  it("vague rules are flagged with a line number; code blocks ignored", () => {
    const r = checkVague([P("# T\n- Write clean code\n```\n- follow best practices\n```\n- Run `pnpm test` before done\n")]);
    expect(r).toHaveLength(1);
    expect(r[0].message).toContain("AGENTS.md:2");
  });
  it("duplicates across files", () => {
    expect(checkDuplicates([P("- Never commit secrets or .env files", "a.md"), P("- never commit secrets or .env files.", "b.md")])).toHaveLength(1);
  });
  it("stale commands: wrong package manager and missing scripts", () => {
    const r = checkCommands([P("- Run `npm run lint`\n- Run `pnpm format`\n- Run `pnpm test` and `pnpm install`")], pnpmStack);
    expect(r.map((x) => x.level)).toEqual(["warn", "fail"]);
    expect(r[1].message).toContain('"format"');
  });
  it("secrets pasted into rules", () => {
    expect(checkSecrets([P("token: ghp_abcdefghijklmnopqrstuvwxyz0123456789")])[0].level).toBe("fail");
    expect(checkSecrets([P("Never print API keys")])).toEqual([]);
  });
  it("global 3-line summary vs project learning mode: warns unless overridden", () => {
    const g = G("- End every update with 3 lines: What works now / Needs decision / Next step");
    expect(checkConflicts([g, P("- End each step with one short check-in question.")])).toHaveLength(1);
    expect(checkConflicts([g, P(`- End each step with one short check-in question.\n- ${OVERRIDE_LINE}`)])).toHaveLength(0);
  });
});

describe("doctor (real git repo)", () => {
  const env = (root: string): Env => ({ git: "2.x", gh: undefined, ghAuthed: false, isRepo: true, gitRoot: root, excludePath: `${root}/.git/info/exclude` });

  it("flags tracked local-only files, unignored .env, missing deny rule and missing gh", () => {
    const root = tmp({ ".env": "K=1", "CLAUDE.md": "- hi\n", ".claude/settings.local.json": "{}" }, true);
    execFileSync("git", ["add", ".claude/settings.local.json"], { cwd: root });
    const home = tmp();
    const all = doctor({ root, home, env: env(root), stack: pnpmStack, platform: "darwin" }).flatMap((s) => s.findings);
    const by = (c: string) => all.filter((f) => f.check === c);
    expect(by("leak")[0].level).toBe("fail");
    expect(by("env")[0].level).toBe("fail");
    expect(by("guardrail")[0].level).toBe("warn");
    expect(by("attribution")[0].level).toBe("warn");
    expect(by("gh")[0].fix).toBe("brew install gh");
  });

  it("passes a clean setup", () => {
    const root = tmp({ ".gitignore": ".env\n", ".env": "K=1", "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "- Run `pnpm test` before saying done.\n", ".claude/settings.json": '{"permissions":{"deny":["Read(./.env)"]}}' }, true);
    const all = doctor({ root, home: tmp(), env: { ...env(root), gh: "2.0", ghAuthed: true }, stack: pnpmStack }).flatMap((s) => s.findings);
    expect(all.filter((f) => f.level === "fail")).toEqual([]);
    expect(all.find((f) => f.check === "guardrail")?.level).toBe("pass");
  });

  it("doctor warns once when CLAUDE.local.md + AGENTS.md exist without an import, and on a big Devin global file", () => {
    const root = tmp({ "CLAUDE.local.md": "- x\n", "AGENTS.md": "- y\n" }, true);
    const home = tmp({ ".codeium/windsurf/memories/global_rules.md": "x".repeat(6_100) });
    const all = doctor({ root, home, env: env(root), stack: pnpmStack }).flatMap((s) => s.findings);
    expect(all.filter((f) => /silently ignores AGENTS.md/.test(f.message))).toHaveLength(1);
    expect(all.some((f) => f.level === "warn" && /global rules past 6,000 chars/.test(f.message))).toBe(true);
  });

  it("broken @import is a fail", () => {
    const root = tmp({ "CLAUDE.md": "@docs/missing.md\n" }, true);
    const all = doctor({ root, home: tmp(), env: env(root), stack: pnpmStack }).flatMap((s) => s.findings);
    expect(all.find((f) => f.check === "import")?.level).toBe("fail");
  });
});
