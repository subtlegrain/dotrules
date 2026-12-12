import type { AskStyle, CodeStyle, HygieneId, Preset, ReviewStyle, Style } from "../types.js";

export interface Choice {
  label: string;
  hint: string;
  rules: string[];
}

/** The exact phrases doctor looks for to accept a deliberate override of global rules. */
export const OVERRIDE_LINE =
  "This project overrides any global closing-summary format: end each step with one check-in question instead.";
export const OVERRIDE_PLAN_LINE = "This project overrides any global plan-first rule: ask only when blocked.";

export const CODE_INFO: Record<CodeStyle, Choice> = {
  surgical: {
    label: "Surgical minimal diffs",
    hint: "touch only what the task needs",
    rules: [
      "Make surgical edits only: touch the lines the task needs, no drive-by refactors or renames.",
      "Match existing patterns; ask before adding a dependency.",
    ],
  },
  balanced: {
    label: "Balanced",
    hint: "focused changes, small related cleanups OK",
    rules: [
      "Keep changes focused on the task; small related cleanups are fine if you mention them.",
      "Follow the repo's existing patterns, naming and folder layout.",
    ],
  },
  explore: {
    label: "Exploratory / prototype",
    hint: "speed over polish",
    rules: [
      "Prototype mode: favour a working result fast over polish; keep the design simple.",
      "Mark every shortcut with `TODO:` so it can be hardened later.",
    ],
  },
};

export const REVIEW_INFO: Record<ReviewStyle, Choice> = {
  gate: {
    label: "1-round P0/P1 gate",
    hint: "one review pass, real bugs only",
    rules: ["Reviews: at most 1 round, fix P0/P1 bugs only, skip wording nitpicks.", "Run the \"before done\" checks under Commands before saying a task is done."],
  },
  strict: {
    label: "Strict: tests + lint + review before done",
    hint: "branches, conventional commits, PRs",
    rules: [
      "Work is not done until lint, typecheck and tests pass locally; say which commands you ran.",
      "Add or update tests for every behaviour change.",
      "One branch per feature (`feat/...`, `fix/...`); never commit directly to the default branch.",
      "Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).",
      "Open PRs with: what changed, why, how it was tested, risks.",
    ],
  },
  light: {
    label: "Light / fast",
    hint: "quick check, flag risks, keep moving",
    rules: ["Light review: run the fastest relevant check (one test file or the typecheck), not the full suite.", "Flag anything risky in one line instead of blocking on it."],
  },
};

export const ASK_INFO: Record<AskStyle, Choice> = {
  upfront: {
    label: "Ask upfront (plan first)",
    hint: "3-5 bullet plan, wait for yes",
    rules: [
      "For any non-trivial task, propose a 3-5 bullet plain-English plan and wait for a \"yes\" before editing.",
      "Explain what changes for the user or business first, then the technical details.",
      "End every update with 3 lines: What works now / Needs your decision / Simplest next step.",
    ],
  },
  blocked: {
    label: "Ask only when blocked",
    hint: "make sensible assumptions, keep going",
    rules: [
      "Make reasonable assumptions and keep going; ask only when blocked or before anything hard to undo.",
      "List the assumptions you made in your final summary.",
      OVERRIDE_PLAN_LINE,
    ],
  },
  checkin: {
    label: "Learning check-ins",
    hint: "explain, one small step, then a question",
    rules: [
      "Before writing non-trivial code, explain the concept in 2-3 plain-English lines.",
      "Work one small step at a time; show the change, then stop.",
      "Now and then, leave a small `TODO(you):` challenge instead of writing everything.",
      "End each step with one short check-in question to confirm understanding.",
      OVERRIDE_LINE,
    ],
  },
};

export interface PresetInfo {
  label: string;
  hint: string;
  style: Style;
}

/** Presets are starting points: each is just a combination of the three working-style choices. */
export const PRESETS_INFO: Record<Preset, PresetInfo> = {
  shipping: { label: "Shipping / Solo Founder", hint: "plan first, small edits, ship fast", style: { code: "surgical", review: "gate", ask: "upfront" } },
  learning: { label: "Learning / Mentor Mode", hint: "explain as you go, one small step at a time", style: { code: "balanced", review: "light", ask: "checkin" } },
  production: { label: "Team / Strict Production", hint: "branches, conventional commits, tests before done", style: { code: "balanced", review: "strict", ask: "blocked" } },
};

/** "Shipping / Solo Founder" if the style matches a preset exactly, else "custom". */
export function styleLabel(style: Style): string {
  const hit = Object.values(PRESETS_INFO).find((p) => p.style.code === style.code && p.style.review === style.review && p.style.ask === style.ask);
  return hit ? hit.label : "custom";
}

/** Builder/reviewer handoff rules added to AGENTS.md when the multi-agent workflow is "roles". */
export const HANDOFF_RULES = [
  "Roles: the builder agent implements; the reviewer agent checks the diff and reports, fixing only P0/P1 issues it is asked to.",
  "One agent per task at a time; never edit files another agent is in the middle of changing.",
  "Never revert, reformat or rewrite another agent's changes without asking the user.",
  "End every turn with a handoff note: files touched, checks run (with results), open questions.",
  "The reviewer starts from the handoff note and `git diff`, not a full-repo read.",
  "Disagreements go to the user as one short question, not back-and-forth edits.",
];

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
