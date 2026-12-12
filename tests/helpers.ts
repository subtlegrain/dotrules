import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Answers, Stack } from "../src/types.js";

export function tmp(files: Record<string, string> = {}, git = false): string {
  const dir = mkdtempSync(join(tmpdir(), "dotrules-"));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  if (git) execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

export const pnpmStack: Stack = {
  labels: ["Node (pnpm)"],
  packageManager: "pnpm",
  scripts: { build: "tsup", lint: "eslint .", test: "vitest run", typecheck: "tsc", "test:e2e": "playwright test" },
  commands: { install: "pnpm install", build: "pnpm build", lint: "pnpm lint", typecheck: "pnpm typecheck", test: "pnpm test", slow: ["pnpm test:e2e"] },
};

export const answers = (o: Partial<Answers> = {}): Answers => ({
  scope: "project",
  agents: ["claude", "codex", "gemini", "cursor", "copilot", "windsurf"],
  preset: "shipping",
  style: { code: "surgical", review: "gate", ask: "upfront" },
  workflow: "independent",
  hygiene: ["concise", "targeted", "delegate", "quietLogs", "noSlowTests", "secrets"],
  hideAttribution: true,
  visibility: "private",
  checklist: true,
  guardrails: true,
  ...o,
});
