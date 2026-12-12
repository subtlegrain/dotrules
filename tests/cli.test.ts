import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { tmp } from "./helpers.js";

const CLI = resolve(__dirname, "..", "dist", "cli.js");
const run = (cwd: string, args: string[], home = tmp()) => spawnSync("node", [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, DOTRULES_HOME: home, NO_COLOR: "1" } });
const pkg = { "package.json": JSON.stringify({ scripts: { build: "tsup", test: "vitest run" } }), "pnpm-lock.yaml": "" };

describe("cli (built dist/cli.js)", () => {
  it("init --dry-run --yes prints files and writes nothing", () => {
    const root = tmp(pkg, true);
    const before = readdirSync(root).sort();
    const r = run(root, ["init", "--dry-run", "--yes"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("AGENTS.md");
    expect(r.stdout).toContain("@AGENTS.md");
    expect(readdirSync(root).sort()).toEqual(before);
    expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8")).not.toContain("dotrules");
  });

  it("init --yes writes, a rerun changes nothing, existing files are never overwritten without --force", () => {
    const root = tmp({ ...pkg, "CLAUDE.md": "my own rules\n" }, true);
    const home = tmp();
    expect(run(root, ["init", "--yes", "--preset", "production"], home).status).toBe(0);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe("my own rules\n");
    expect(existsSync(join(root, "AGENTS.md"))).toBe(true);
    const again = run(root, ["init", "--yes", "--preset", "production"], home);
    expect(again.stdout).not.toMatch(/✔ AGENTS\.md/);
    expect(run(root, ["init", "--yes", "--preset", "production", "--force"], home).status).toBe(0);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8").startsWith("@AGENTS.md")).toBe(true);
    expect(readFileSync(join(root, "CLAUDE.md.bak"), "utf8")).toBe("my own rules\n");
    // undo pops the --force run, then the first run
    run(root, ["undo", "--yes"], home);
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8")).toBe("my own rules\n");
    run(root, ["undo", "--yes"], home);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
  });

  it("--version matches package.json", () => {
    const { version } = JSON.parse(readFileSync(resolve(__dirname, "..", "package.json"), "utf8"));
    expect(run(tmp(), ["--version"]).stdout.trim()).toBe(version);
  });

  it("no TTY and no --yes: clear error instead of hanging", () => {
    const r = run(tmp(pkg), ["init"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--yes");
  });

  it("explain works without a TTY; unknown topic exits 1", () => {
    expect(run(tmp(), ["explain"]).stdout).toContain("agents-md");
    expect(run(tmp(), ["explain", "exclude"]).stdout).toContain(".git/info/exclude");
    expect(run(tmp(), ["explain", "nope"]).status).toBe(1);
  });

  it("doctor exits 1 on fail and 0 on a clean generated setup", () => {
    const root = tmp({ ...pkg, ".gitignore": ".env\n" }, true);
    const home = tmp();
    run(root, ["init", "--yes"], home);
    const ok = run(root, ["doctor"], home);
    expect(ok.stdout, ok.stdout).toMatch(/ 0 fail/);
    const bad = tmp({ ...pkg, ".env": "K=1" }, true);
    expect(run(bad, ["doctor"], home).status).toBe(1);
  });
});

describe("cli regressions", () => {
  it("stealth from a subfolder leaves git status clean", () => {
    const top = tmp({ "sub/package.json": "{}" }, true);
    const sub = join(top, "sub");
    expect(run(sub, ["init", "--yes", "--scope", "stealth"]).status).toBe(0);
    const st = spawnSync("git", ["status", "--porcelain", "-uall"], { cwd: top, encoding: "utf8" }).stdout;
    expect(st.trim()).toBe("?? sub/package.json");
  });
  it("undo --dry-run changes nothing", () => {
    const root = tmp(pkg, true);
    const home = tmp();
    run(root, ["init", "--yes"], home);
    run(root, ["undo", "--dry-run", "--yes"], home);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(true);
  });
});

describe("v0.2.0 flags and prompt", () => {
  it("--code/--review/--ask override the preset; --workflow roles adds the handoff section", () => {
    const r = run(tmp(pkg, true), ["init", "--dry-run", "--preset", "shipping", "--review", "strict", "--agents", "claude,cursor", "--workflow", "roles"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Make surgical edits only");
    expect(r.stdout).toContain("Conventional Commits");
    expect(r.stdout).toContain("## Multi-agent handoff");
    expect(r.stdout).toContain("Working style (custom)");
  });
  it("invalid values and roles with one agent fail with the allowed list", () => {
    const bad = run(tmp(pkg), ["init", "--dry-run", "--code", "fast"]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("surgical, balanced, explore");
    expect(run(tmp(pkg), ["init", "--dry-run", "--agents", "claude", "--workflow", "roles"]).status).toBe(2);
  });
  it("prompt prints plain text with no network and honours --agent", () => {
    const r = run(tmp(pkg), ["prompt", "--agent", "copilot"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("This prompt is for GitHub Copilot.");
    expect(r.stdout).toContain("--review    gate | strict | light");
    expect(run(tmp(pkg), ["prompt", "--agent", "vim"]).status).toBe(2);
  });
});
