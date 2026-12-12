import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GenFile } from "../src/types.js";
import { addExcludeLines, applyPlan, lineDiff, mergeJson, mergeLines, planAll, planFile, readRuns, removeExcludeLines, undo } from "../src/writer.js";
import { tmp } from "./helpers.js";

const text = (path: string, content: string, extra: Partial<GenFile> = {}): GenFile => ({ path, base: "project", kind: "text", content, description: "", ...extra });

describe(".git/info/exclude", () => {
  it("adds once under one header (idempotent)", () => {
    const a = addExcludeLines("# git default\n", ["/.claude/", "/AGENTS.md"]);
    const b = addExcludeLines(a.content, ["/.claude/", "/AGENTS.md"]);
    expect(a.added).toEqual(["/.claude/", "/AGENTS.md"]);
    expect(b.added).toEqual([]);
    expect(b.content).toBe(a.content);
    expect(a.content.match(/# agentrules/g)).toHaveLength(1);
  });
  it("remove restores the original", () => {
    const a = addExcludeLines("# git default\n", ["/.claude/"]);
    expect(removeExcludeLines(a.content, ["/.claude/"]).trim()).toBe("# git default");
  });
});

describe("merging", () => {
  it("JSON keeps existing keys and unions arrays", () => {
    const merged = mergeJson({ model: "x", permissions: { deny: ["Read(./a)"], allow: ["Bash(ls)"] } }, { permissions: { deny: ["Read(./a)", "Read(./.env)"] } });
    expect(merged).toEqual({ model: "x", permissions: { deny: ["Read(./a)", "Read(./.env)"], allow: ["Bash(ls)"] } });
  });
  it("ignore lines are appended once", () => {
    expect(mergeLines("node_modules\n.env\n", ".env\nsecrets/\n")).toBe("node_modules\n.env\nsecrets/\n");
  });
});

describe("planning", () => {
  it("statuses: create, same, conflict, merge, invalid JSON", () => {
    const root = tmp({ "same.md": "a\n", "diff.md": "mine\n", "s.json": '{"a":1}', "bad.json": "{nope" });
    const r = { root, home: root };
    expect(planFile(text("new.md", "x\n"), r).status).toBe("create");
    expect(planFile(text("same.md", "a\n"), r).status).toBe("same");
    expect(planFile(text("diff.md", "theirs\n"), r).status).toBe("conflict");
    expect(planFile(text("s.json", '{"b":2}', { kind: "json" }), r).next).toContain('"a": 1');
    expect(planFile(text("bad.json", "{}", { kind: "json" }), r).status).toBe("invalid");
  });
  it("planning never touches disk (dry-run)", () => {
    const root = tmp({ "diff.md": "mine\n" });
    planAll([text("new.md", "x"), text("diff.md", "theirs")], { root, home: root });
    expect(existsSync(join(root, "new.md"))).toBe(false);
    expect(readFileSync(join(root, "diff.md"), "utf8")).toBe("mine\n");
  });
  it("diff shows + and - lines", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual(["  a", "+ B", "- b", "  c"]);
  });
});

describe("apply + undo", () => {
  it("skip keeps file; write backs up; undo restores everything and pops one run", async () => {
    const root = tmp({ "keep.md": "mine\n", "over.md": "old\n" }, true);
    const exclude = join(root, ".git", "info", "exclude");
    const manifest = join(root, ".git", "agentrules", "last-run.json");
    const items = planAll([text("keep.md", "new"), text("over.md", "new\n"), text("dir/created.md", "c\n", { exclude: "/dir/created.md" })], { root, home: root });
    const res = await applyPlan(items, { root, home: root, excludePath: exclude, manifestFile: manifest, decide: async (i) => (i.file.path === "keep.md" ? "skip" : "write") });
    expect(readFileSync(join(root, "keep.md"), "utf8")).toBe("mine\n");
    expect(readFileSync(join(root, "over.md.bak"), "utf8")).toBe("old\n");
    expect(res.excluded).toEqual(["/dir/created.md", "/over.md.bak"]);
    expect(readRuns(manifest)).toHaveLength(1);

    const u = undo(manifest)!;
    expect(u.kept).toEqual([]);
    expect(readFileSync(join(root, "over.md"), "utf8")).toBe("old\n");
    expect(existsSync(join(root, "over.md.bak"))).toBe(false);
    expect(existsSync(join(root, "dir"))).toBe(false);
    expect(readFileSync(exclude, "utf8")).not.toContain("agentrules");
    expect(existsSync(manifest)).toBe(false);
  });
  it("undo leaves files the user edited since", async () => {
    const root = tmp();
    const manifest = join(root, "m.json");
    await applyPlan(planAll([text("a.md", "x\n")], { root, home: root }), { root, home: root, manifestFile: manifest, decide: async () => "write" });
    writeFileSync(join(root, "a.md"), "edited\n");
    expect(undo(manifest)!.kept).toEqual([join(root, "a.md")]);
    expect(existsSync(join(root, "a.md"))).toBe(true);
  });
});

describe("reviewer regressions", () => {
  it("changing an existing JSON value is a conflict; adding to a list is a merge", () => {
    const root = tmp({ ".gemini/settings.json": '{"context":{"fileName":["GEMINI.md","NOTES.md"]}}', "a.json": '{"attribution":{"commit":"mine"}}' });
    const r = { root, home: root };
    const g = planFile(text(".gemini/settings.json", '{"context":{"fileName":"AGENTS.md"}}', { kind: "json" }), r);
    expect(g.status).toBe("merge");
    expect(JSON.parse(g.next).context.fileName).toEqual(["AGENTS.md", "GEMINI.md", "NOTES.md"]);
    expect(planFile(text("a.json", '{"attribution":{"commit":""}}', { kind: "json" }), r).status).toBe("conflict");
  });
  it("exclude patterns are anchored to the repo root when run from a subfolder", async () => {
    const top = tmp({}, true);
    const root = join(top, "sub");
    const items = planAll([text("AGENTS.md", "x\n", { exclude: "/AGENTS.md" })], { root, home: root });
    const res = await applyPlan(items, { root, home: root, excludePath: join(top, ".git", "info", "exclude"), excludePrefix: "sub", decide: async () => "write" });
    expect(res.excluded).toEqual(["/sub/AGENTS.md"]);
  });
});
