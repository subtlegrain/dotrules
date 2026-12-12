import pc from "picocolors";

export interface Topic {
  title: string;
  /** Where it lives / when it loads / trap, in plain English. */
  lines: string[];
}

export const TOPICS: Record<string, Topic> = {
  "agents-md": {
    title: "AGENTS.md: the shared rulebook",
    lines: [
      "What: one Markdown file of rules that many agents read (Codex, Cursor, Devin Desktop, GitHub Copilot, Gemini if told to).",
      "Where: repo root. Nested AGENTS.md files in sub-folders add rules for that folder.",
      "When: loaded at the start of every session, so every line costs tokens every time.",
      "Why it matters: with 2+ tools, keep rules here once and make every other file a thin pointer, so rules never drift apart.",
      "Trap: Claude Code reads AGENTS.md only when the repo has no CLAUDE.md. Once a CLAUDE.md exists, AGENTS.md is silently ignored unless CLAUDE.md imports it with @AGENTS.md.",
    ],
  },
  "claude-md": {
    title: "CLAUDE.md: Claude Code's memory",
    lines: [
      "Where: ~/.claude/CLAUDE.md (you, every project), ./CLAUDE.md or ./.claude/CLAUDE.md (this project), CLAUDE.local.md (you, this project).",
      "When: all of them load at session start, global first, and stay in context the whole session.",
      "Imports: a line with @path/file.md pulls that file in. @AGENTS.md is how Claude shares rules with other tools.",
      "Trap: with both CLAUDE.md and AGENTS.md and no @AGENTS.md import, Claude ignores AGENTS.md, and you maintain two rulebooks that slowly contradict each other.",
      "Trap: rules are requests, not locks. For must-never-happen things (reading .env), use permissions.deny in .claude/settings.json.",
    ],
  },
  settings: {
    title: ".claude/settings.json vs settings.local.json",
    lines: [
      "settings.json: shared team settings (permissions, hooks). Commit it.",
      "settings.local.json: just you on this machine (e.g. hiding attribution). Never commit it; dotrules excludes it.",
      "Attribution: { \"attribution\": { \"commit\": \"\", \"pr\": \"\" } } removes Claude's Co-Authored-By trailer and PR footer.",
      "Guardrails: { \"permissions\": { \"deny\": [\"Read(./.env)\"] } } blocks reads, even if the model 'forgets' a rule.",
    ],
  },
  gemini: {
    title: "Gemini CLI: GEMINI.md and .gemini/settings.json",
    lines: [
      "Default: reads GEMINI.md (~/.gemini/GEMINI.md globally, then from the project folders).",
      "Shared setup: .gemini/settings.json with { \"context\": { \"fileName\": \"AGENTS.md\" } } makes it read AGENTS.md instead.",
      "Older versions used a top-level \"contextFileName\" key; dotrules context reads both.",
      ".geminiignore hides files (like .env) from Gemini's file tools.",
    ],
  },
  cursor: {
    title: "Cursor: .cursor/rules/*.mdc",
    lines: [
      "Each .mdc file has a small YAML header (frontmatter) between --- lines.",
      "alwaysApply: true = loaded in every chat. globs: src/**/*.ts = only when those files are involved.",
      "@AGENTS.md inside a rule attaches that file, so one bridge rule can point at the shared rulebook.",
      "Trap: .cursorrules (one file at the root) is the legacy format. .cursorignore hides files from the AI.",
    ],
  },
  copilot: {
    title: "GitHub Copilot: .github/copilot-instructions.md",
    lines: [
      "Loaded into Copilot Chat and code review for this repo. Copilot also reads AGENTS.md natively.",
      "Path-specific rules: .github/instructions/NAME.instructions.md with an applyTo: \"glob\" header.",
      "Personal rules live in your GitHub/VS Code settings, not in a file.",
    ],
  },
  devin: {
    title: "Devin Desktop (formerly Windsurf): .devin/rules/*.md",
    lines: [
      "Each rule has a header with trigger: always_on | model_decision | glob | manual.",
      "Windsurf became Devin Desktop in June 2026: .devin/rules/ is preferred; .windsurf/rules/ and .windsurfrules still work as fallbacks.",
      "Also reads AGENTS.md at the root natively.",
      "Trap: rule files have a character limit (~12k per workspace file, ~6k global); text past it is dropped silently.",
    ],
  },
  codex: {
    title: "Codex CLI: AGENTS.md",
    lines: [
      "Reads ~/.codex/AGENTS.md (you), then AGENTS.md from the git root down to your current folder.",
      "AGENTS.override.md in a folder replaces AGENTS.md for that folder.",
      "Trap: Codex stops reading after 32 KiB combined by default; long files lose their last rules.",
    ],
  },
  length: {
    title: "Why short files win (the 150-line rule of thumb)",
    lines: [
      "Models can only juggle so many instructions at once; the tool's own system prompt already uses part of that budget.",
      "Past ~150 lines, rules start getting skipped, and the ones skipped are hard to predict.",
      "Every line is sent every session: a 300-line file can cost thousands of tokens before you type anything.",
      "Keep only rules the agent gets wrong without them. Vague rules (\"write clean code\") cost tokens and change nothing.",
      "Check yours: npx @subtlegrain/dotrules context (what loads, and its cost) and npx @subtlegrain/dotrules doctor (what to cut).",
    ],
  },
  exclude: {
    title: ".git/info/exclude vs .gitignore",
    lines: [
      ".gitignore is a committed file: everyone sees it, and it tells the team you use AI tools.",
      ".git/info/exclude works the same way but lives inside .git/, so it's private to your machine and never committed.",
      "Stealth mode puts your AI files there, so they never show in git status or commits (useful in client repos).",
      "Trap: neither one hides a file git already tracks. Untrack it first: git rm --cached <file> (the file stays on disk).",
    ],
  },
  stealth: {
    title: "Stealth (local-only) setup",
    lines: [
      "Writes your AI files as usual but lists every one in .git/info/exclude.",
      "Claude's file moves to .claude/CLAUDE.md, so the whole .claude/ folder can be excluded in one line.",
      "Doctor checks that none of them got committed by accident. `npx @subtlegrain/dotrules undo` removes everything again.",
    ],
  },
  guardrails: {
    title: "Rules vs guardrails",
    lines: [
      "A rule in a Markdown file is a request. The model usually follows it, but nothing forces it to.",
      "A guardrail is a tool setting that blocks the action: Claude's permissions.deny, .cursorignore, .geminiignore.",
      "dotrules writes both for secrets, and tells you which tools only have the request.",
    ],
  },
  tokens: {
    title: "Token & quota hygiene",
    lines: [
      "Instruction files load every session, so trimming them saves tokens on every prompt.",
      "Most waste comes from tool output: whole-directory reads, full test logs, huge diffs.",
      "That's why the hygiene rules ask for targeted reads, failures-only test output, and subagents for noisy work.",
      "Private repos: GitHub Actions minutes are limited, so verify locally instead of pushing to 'see if CI passes'.",
    ],
  },
  "working-style": {
    title: "Working style: code, review, questions (+ multi-agent roles)",
    lines: [
      "Three plain-English choices decide the agent's habits. Presets are just starting points for them.",
      "Code (--code): surgical = minimal diffs · balanced = focused, small cleanups OK · explore = prototype speed, shortcuts marked TODO.",
      "Review (--review): gate = 1 round, P0/P1 only · strict = tests + lint + branches + Conventional Commits + PRs · light = fastest check, flag risks.",
      "Questions (--ask): upfront = plan first, wait for yes · blocked = assume and keep going · checkin = explain, small step, then a question.",
      "With 2+ agents, --workflow roles adds a short handoff section: builder vs reviewer, a handoff note (files touched, checks run), and no undoing each other's work.",
      "blocked and checkin add one 'this project overrides…' line, so doctor won't report a conflict with your global plan-first or summary rules.",
    ],
  },
  prompt: {
    title: "Agent-guided setup (dotrules prompt): no API keys",
    lines: [
      "npx @subtlegrain/dotrules prompt prints a short interview prompt built from your repo (stack, real commands, tools in use).",
      "Paste it into Claude Code, Codex, Gemini CLI, Cursor, Copilot or Devin Desktop; --agent <tool> tailors the wording.",
      "The agent asks you 3-4 questions, checks the repo's conventions, previews init with --dry-run, and writes only after you say yes.",
      "The prompt lists the exact valid flags and values, so the agent can't invent options. dotrules itself makes no network calls.",
    ],
  },
  gh: {
    title: "Git + GitHub CLI (gh) pull request flow",
    lines: [
      "Install: macOS brew install gh · Windows winget install --id GitHub.cli · Linux sudo apt install gh.",
      "Log in once: gh auth login → GitHub.com → HTTPS → Login with a web browser → paste the code shown.",
      "Flow: git switch -c feat/thing → commit → git push -u origin HEAD → gh pr create --fill → gh pr checks → gh pr merge.",
      "Agents use gh to open PRs, read CI failures and reply to reviews, so a logged-in gh unlocks a lot.",
    ],
  },
};

export const formatTopic = (id: string) => {
  const t = TOPICS[id];
  return [pc.bold(t.title), ...t.lines.map((l) => `  ${pc.cyan("•")} ${l}`)].join("\n");
};

export const topicList = () =>
  [pc.bold("Topics") + pc.dim("  (run: dotrules explain <topic>)"), ...Object.entries(TOPICS).map(([id, t]) => `  ${pc.cyan(id.padEnd(11))} ${t.title}`)].join("\n");
