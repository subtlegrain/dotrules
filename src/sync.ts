import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { run } from "./detect.js";
import { BRIDGE_MARKER } from "./templates/shared.js";
import { copilotBridge, cursorBridge, geminiSettings, windsurfBridge } from "./templates/index.js";
import type { GenFile } from "./types.js";

export type DriftStatus = "ok" | "drift" | "no-import" | "own-rules";

export interface DriftItem {
  path: string;
  status: DriftStatus;
  message: string;
  /** What `sync` would write to fix it (undefined = needs a human). */
  fix?: GenFile;
}

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

const BRIDGES: { path: string; make: () => string }[] = [
  { path: ".cursor/rules/project.mdc", make: cursorBridge },
  { path: ".github/copilot-instructions.md", make: copilotBridge },
  { path: ".devin/rules/project.md", make: windsurfBridge },
  { path: ".windsurf/rules/project.md", make: windsurfBridge }, // pre-rebrand location, still checked
];

/** Compare tool files to what they should be, given AGENTS.md as the single source. */
export function checkDrift(root: string): { hasSource: boolean; items: DriftItem[] } {
  const items: DriftItem[] = [];
  if (!existsSync(join(root, "AGENTS.md"))) return { hasSource: false, items };

  for (const [path, ref] of [
    ["CLAUDE.md", "@AGENTS.md"],
    [".claude/CLAUDE.md", "@../AGENTS.md"],
  ] as const) {
    const text = read(join(root, path));
    if (text === undefined) continue;
    if (/(^|\s)@(\.\.\/|\.\/)?AGENTS\.md\b/m.test(text)) items.push({ path, status: "ok", message: `${path} imports AGENTS.md` });
    else
      items.push({
        path,
        status: "no-import",
        message: `${path} does not import AGENTS.md; Claude Code silently ignores AGENTS.md when a CLAUDE.md exists.`,
        fix: { path, base: "project", kind: "text", content: `${ref}\n\n${text}`, description: `Add ${ref} to the top` },
      });
  }

  for (const b of BRIDGES) {
    const text = read(join(root, b.path));
    if (text === undefined) continue;
    const expected = b.make();
    if (text === expected) items.push({ path: b.path, status: "ok", message: `${b.path} is in sync` });
    else if (text.includes(BRIDGE_MARKER))
      items.push({ path: b.path, status: "drift", message: `${b.path} was edited by hand; rules belong in AGENTS.md.`, fix: { path: b.path, base: "project", kind: "text", content: expected, description: "Regenerate bridge" } });
    else if (!/AGENTS\.md/.test(text))
      items.push({ path: b.path, status: "own-rules", message: `${b.path} has its own rules that can drift from AGENTS.md. Run \`npx @subtlegrain/dotrules adopt\` to merge them.` });
    else items.push({ path: b.path, status: "ok", message: `${b.path} points at AGENTS.md` });
  }

  const gs = read(join(root, ".gemini", "settings.json"));
  if (gs !== undefined) {
    let names: unknown;
    try {
      const j = JSON.parse(gs);
      names = j?.context?.fileName ?? j?.contextFileName;
    } catch {
      names = undefined;
    }
    const ok = names === "AGENTS.md" || (Array.isArray(names) && names.includes("AGENTS.md"));
    items.push(
      ok
        ? { path: ".gemini/settings.json", status: "ok", message: "Gemini loads AGENTS.md" }
        : { path: ".gemini/settings.json", status: "drift", message: "Gemini CLI is not pointed at AGENTS.md.", fix: { path: ".gemini/settings.json", base: "project", kind: "json", content: geminiSettings(), description: "Set context.fileName" } },
    );
  }
  return { hasSource: true, items };
}

export const HOOK_LINE = "npx --yes @subtlegrain/dotrules sync --check || { echo 'dotrules: AI rule files drifted. Run: npx @subtlegrain/dotrules sync'; exit 1; }";

/** Install a local pre-commit hook. Never overwrites an existing hook. */
export function installHook(root: string): { installed: boolean; path?: string; reason?: string } {
  const r = run("git", ["rev-parse", "--git-path", "hooks/pre-commit"], root);
  if (!r.ok) return { installed: false, reason: "not a git repository" };
  const path = resolve(root, r.out.split("\n")[0]);
  if (existsSync(path)) return { installed: false, path, reason: `a pre-commit hook already exists; add this line yourself:\n  ${HOOK_LINE}` };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n# Added by dotrules: keeps AI tool files in sync with AGENTS.md\n${HOOK_LINE}\n`);
  chmodSync(path, 0o755);
  return { installed: true, path };
}
