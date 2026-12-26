// Numbers for the tests: all zeros, the given ones changed.

import type { Numbers, NumbersAnswer } from "../../../shared/numbers.ts";

export const numbers = (patch: Partial<Numbers> = {}): Numbers => ({
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0,
  unpricedTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  workMs: 0,
  subAgentsMs: 0,
  messages: 0,
  words: 0,
  sessions: 0,
  uncounted: 0,
  ...patch,
});

export const numbersAnswer = (patch: Partial<NumbersAnswer> = {}): NumbersAnswer => ({
  epoch: "e",
  revision: 1,
  indexing: false,
  period: { from: null, to: "2026-12-18T15:45:00.000Z" },
  total: numbers(),
  before: null,
  undated: null,
  split: "project",
  weeks: [],
  projects: [],
  expensive: [],
  leftOut: { sessions: 0, costUsd: 0 },
  models: [],
  agents: [],
  tools: [],
  uncounted: { waiting: 0, failed: 0, withoutCopy: 0, behind: 0 },
  ...patch,
});
