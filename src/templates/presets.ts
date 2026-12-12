import type { HygieneId, Preset } from "../types.js";

export interface PresetInfo {
  label: string;
  hint: string;
  rules: string[];
}

/** The exact phrase doctor looks for to accept a deliberate override of global rules. */
export const OVERRIDE_LINE =
  "This project overrides any global closing-summary format: end each step with one check-in question instead.";

export const PRESETS_INFO: Record<Preset, PresetInfo> = {
  shipping: {
    label: "Shipping / Solo Founder",
    hint: "plan first, small edits, ship fast",
    rules: [
      "For any non-trivial task, propose a 3-5 bullet plain-English plan and wait for a \"yes\" before editing.",
      "Make surgical edits only: touch the lines the task needs, no drive-by refactors or renames.",
      "Explain what changes for the user or business first, then the technical details.",
      "Reviews: at most 1 round, fix P0/P1 bugs only, skip wording nitpicks.",
      "End every update with 3 lines: What works now / Needs your decision / Simplest next step.",
    ],
  },
  learning: {
    label: "Learning / Mentor Mode",
    hint: "explain as you go, one small step at a time",
    rules: [
      "Before writing non-trivial code, explain the concept in 2-3 plain-English lines.",
      "Work one small step at a time; show the change, then stop.",
      "Now and then, leave a small `TODO(you):` challenge instead of writing everything.",
      "End each step with one short check-in question to confirm understanding.",
      OVERRIDE_LINE,
    ],
  },
  production: {
    label: "Team / Strict Production",
    hint: "branches, conventional commits, tests before done",
    rules: [
      "One branch per feature (`feat/...`, `fix/...`); never commit directly to the default branch.",
      "Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).",
      "Work is not done until lint, typecheck and tests pass locally; say which commands you ran.",
      "Open PRs with the template: what changed, why, how it was tested, risks.",
      "Add or update tests for every behaviour change.",
    ],
  },
};

export interface HygieneInfo {
  label: string;
  rule: string;
  /** Claude Code-specific (goes in CLAUDE.md, not AGENTS.md). */
  claudeOnly?: boolean;
}

export const HYGIENE: Record<HygieneId, HygieneInfo> = {
  concise: { label: "Concise output, no narration of obvious steps", rule: "Be concise. Do not narrate obvious steps or repeat file contents back." },
  targeted: { label: "Targeted file/line reads only", rule: "Read only the files and line ranges you need; never dump whole directories." },
  delegate: {
    label: "Delegate verbose searches/tests/diff reviews to subagents",
    rule: "Delegate wide searches, verbose test runs and diff reviews to subagents; bring back only a short summary.",
    claudeOnly: true,
  },
  quietLogs: { label: "Failures + 1-line summary only; full logs to /tmp/", rule: "When running tests, print only failures and a 1-line summary; write full logs to /tmp/." },
  noSlowTests: { label: "Never run slow E2E/API tests on session start", rule: "Never run slow E2E/API/integration tests automatically or at session start; ask first." },
  secrets: { label: "Never read, print, or commit .env, API keys or secrets", rule: "Never read, print, or commit `.env` files, API keys or secrets." },
};

export const HYGIENE_ORDER: HygieneId[] = ["concise", "targeted", "delegate", "quietLogs", "noSlowTests", "secrets"];
