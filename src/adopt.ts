import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { frontmatter } from "./context.js";
import { normalizeRule } from "./lint.js";
import { BRIDGE_MARKER, SOURCE_MARKER, commandLines } from "./templates/shared.js";
import { claudeBridge, copilotBridge, cursorBridge, geminiSettings, windsurfBridge } from "./templates/index.js";
import type { AgentId, GenFile, Stack } from "./types.js";

export interface Source {
  path: string;
  agent: AgentId;
  text: string;
}

export interface AdoptPlan {
  sources: Source[];
  agentsMd: string;
  files: GenFile[];
  /** Files merged into AGENTS.md that should be moved aside (backed up) so rules aren't loaded twice. */
  remove: string[];
  conflicts: string[];
  lines: number;
}

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const ls = (dir: string, ext: string) => {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(ext))
      .sort()
      .map((f) => join(dir, f));
  } catch {
    return [];
  }
};
const rel = (root: string, abs: string) => abs.slice(root.length + 1).split("\\").join("/");

/** Find every existing always-on instruction file that has its own rules (not an dotrules bridge). */
export function findSources(root: string): Source[] {
  const out: Source[] = [];
  const add = (abs: string, agent: AgentId) => {
    const text = read(abs);
    if (text === undefined || text.includes(BRIDGE_MARKER) || !text.trim()) return;
    // A CLAUDE.md that already imports AGENTS.md is wired correctly; its extra lines are Claude-only rules.
    if (agent === "claude" && /(^|\s)@(\.\.\/|\.\/)?AGENTS\.md\b/m.test(text)) return;
    out.push({ path: rel(root, abs), agent, text });
  };
  add(join(root, "AGENTS.md"), "codex");
  add(join(root, "CLAUDE.md"), "claude");
  add(join(root, ".claude", "CLAUDE.md"), "claude");
  add(join(root, "GEMINI.md"), "gemini");
  add(join(root, ".cursorrules"), "cursor");
  for (const f of ls(join(root, ".cursor", "rules"), ".mdc")) {
    const fm = frontmatter(read(f) ?? "");
    if (fm.alwaysApply === "true" || (!fm.globs && !fm.description)) add(f, "cursor");
  }
  add(join(root, ".github", "copilot-instructions.md"), "copilot");
  add(join(root, ".windsurfrules"), "windsurf");
  for (const dir of [".devin", ".windsurf"]) for (const f of ls(join(root, dir, "rules"), ".md")) if (frontmatter(read(f) ?? "").trigger === "always_on") add(f, "windsurf");
  return out;
}

const stripFrontmatter = (t: string) => t.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
const isNoise = (l: string) =>
  /^\s*@(\.\.\/|\.\/)?AGENTS\.md\s*$/.test(l) || l.includes(SOURCE_MARKER) || /^<!--.*dotrules.*-->$/.test(l.trim()) || /^<!-- Claude Code (reads CLAUDE\.md|skips AGENTS\.md)/.test(l.trim());

const NEG = /\b(never|don'?t|do not|avoid|no longer|must not|shouldn'?t|should not|not)\b/i;
// Words that set a rule's strength, not its topic ("prefer X" and "never use X" are about the same X).
const FILLER = /\b(never|always|don'?t|do not|avoid|must|must not|should|should not|shouldn'?t|please|not|no longer|prefer|use)\b/gi;

/** Rules that say opposite things about the same topic, plus mixed package managers. */
export function findConflicts(sources: Source[]): string[] {
  const out: string[] = [];
  const byKey = new Map<string, { neg: boolean; line: string; file: string }[]>();
  for (const s of sources)
    for (const line of s.text.split(/\r?\n/)) {
      if (!/^\s*([-*]|\d+\.)\s/.test(line)) continue;
      const key = normalizeRule(line).replace(FILLER, "").replace(/\s+/g, " ").trim();
      if (key.length < 8) continue;
      const list = byKey.get(key) ?? [];
      list.push({ neg: NEG.test(line), line: line.trim(), file: s.path });
      byKey.set(key, list);
    }
  for (const list of byKey.values()) {
    const a = list.find((x) => x.neg);
    const b = list.find((x) => !x.neg);
    if (a && b) out.push(`"${b.line}" (${b.file}) vs "${a.line}" (${a.file})`);
  }
  const pms = new Map<string, string>();
  for (const s of sources) for (const m of s.text.matchAll(/\b(npm|pnpm|yarn|bun)\s+(install|run|test|add|i)\b/g)) if (!pms.has(m[1])) pms.set(m[1], s.path);
  if (pms.size > 1) out.push(`Mixed package managers: ${[...pms].map(([pm, f]) => `${pm} (${f})`).join(", ")}`);
  return out;
}

/** Merge sections by heading, dropping duplicate rules. Code blocks are kept intact. */
export function mergeSources(sources: Source[]): { sections: Map<string, string[]>; order: string[] } {
  const sections = new Map<string, string[]>();
  const order: string[] = [];
  const seen = new Set<string>();
  const titles = new Map<string, string>();
  for (const s of sources) {
    let current = "General";
    let fenced = false;
    let firstHeading = true;
    for (const line of stripFrontmatter(s.text).split(/\r?\n/)) {
      if (isNoise(line)) continue;
      const fence = /^\s*(```|~~~)/.test(line);
      if (!fenced && /^#{1,3}\s/.test(line)) {
        const title = line.replace(/^#+\s*/, "").trim();
        if (/^#\s/.test(line) && firstHeading) {
          firstHeading = false;
          continue; // a file's H1 title is not a section
        }
        firstHeading = false;
        const prev = sections.get(current);
        while (prev?.length && prev[prev.length - 1] === "") prev.pop();
        const k = title.toLowerCase();
        current = titles.get(k) ?? title;
        titles.set(k, current);
        continue;
      }
      if (!sections.has(current)) {
        sections.set(current, []);
        order.push(current);
      }
      const bucket = sections.get(current)!;
      if (fence) fenced = !fenced;
      if (fenced || fence) {
        bucket.push(line);
        continue;
      }
      if (!line.trim()) {
        if (bucket.length && bucket[bucket.length - 1] !== "") bucket.push("");
        continue;
      }
      const k = normalizeRule(line);
      if (k.length >= 8 && seen.has(k)) continue;
      seen.add(k);
      bucket.push(line);
    }
    for (const v of sections.values()) while (v.length && v[v.length - 1] === "") v.pop();
  }
  for (const [k, v] of sections) {
    while (v.length && v[v.length - 1] === "") v.pop();
    if (!v.length) {
      sections.delete(k);
      order.splice(order.indexOf(k), 1);
    }
  }
  return { sections, order };
}

export function planAdopt(root: string, stack: Stack): AdoptPlan {
  const sources = findSources(root);
  const { sections, order } = mergeSources(sources);
  const lines = ["# Agent rules", "", `Single source of truth for every AI coding agent in this repo (merged from: ${sources.map((s) => s.path).join(", ") || "nothing"}).`, ""];
  const cmds = commandLines(stack);
  if (cmds.length && !order.some((t) => /command/i.test(t))) lines.push("## Commands (detected; use these exact commands)", ...cmds, "");
  for (const t of order) lines.push(`## ${t}`, ...sections.get(t)!, "");
  lines.push(SOURCE_MARKER);
  const agentsMd = `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;

  const files: GenFile[] = [{ path: "AGENTS.md", base: "project", kind: "text", content: agentsMd, description: "Merged rules from every tool file (duplicates removed)." }];
  const remove: string[] = [];
  const tools = new Set(sources.map((s) => s.agent));
  const bridge = (path: string, content: string, description: string, kind: GenFile["kind"] = "text") => files.push({ path, base: "project", kind, content, description });

  for (const s of sources) {
    if (s.path === "CLAUDE.md") bridge("CLAUDE.md", claudeBridge(false), "Now imports AGENTS.md");
    if (s.path === ".claude/CLAUDE.md") bridge(".claude/CLAUDE.md", claudeBridge(true), "Now imports AGENTS.md");
    if (s.path === "GEMINI.md") remove.push("GEMINI.md");
    if (s.path === ".cursorrules" || (s.path.startsWith(".cursor/rules/") && s.path !== ".cursor/rules/project.mdc")) remove.push(s.path);
    // Devin Desktop's preferred home is .devin/rules/project.md; older Windsurf locations get merged and moved aside.
    if (s.path === ".windsurfrules" || s.path.startsWith(".windsurf/rules/") || (s.path.startsWith(".devin/rules/") && s.path !== ".devin/rules/project.md")) remove.push(s.path);
  }
  if (tools.has("gemini")) bridge(".gemini/settings.json", geminiSettings(), "Gemini now loads AGENTS.md", "json");
  if (tools.has("cursor")) bridge(".cursor/rules/project.mdc", cursorBridge(), "Cursor rule now points at AGENTS.md");
  if (tools.has("copilot")) bridge(".github/copilot-instructions.md", copilotBridge(), "Copilot now points at AGENTS.md");
  if (tools.has("windsurf")) bridge(".devin/rules/project.md", windsurfBridge(), "Devin Desktop (Windsurf) rule now points at AGENTS.md");

  return { sources, agentsMd, files, remove: remove.filter((p) => existsSync(join(root, p))), conflicts: findConflicts(sources), lines: agentsMd.split("\n").length - 1 };
}
