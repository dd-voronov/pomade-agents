import { describe, expect, it } from "vitest";

import { createSecrets } from "./secrets.ts";
import { claude, textOf } from "./test-transcripts.ts";

/** Made up, and put together here so that no scanner takes one in the source for a real key. */
const key = (...parts: string[]): string => parts.join("");
const VALUE = key("q7Rt9", "ZbX2", "mLw4", "KpV8", "sHd1");

describe("secrets", () => {
  it.each([
    ["GitLab token", key("glpat", "-", VALUE)],
    ["GitHub token", key("gh", "p_", VALUE, "aa")],
    ["AWS key id", key("AK", "IA", "Q7RT9ZBX2MLW4KPV")],
    ["Slack token", key("xox", "b-", "12345678-", VALUE)],
    ["Anthropic key", key("sk", "-ant-", "api03-", VALUE)],
    ["OpenAI key", key("sk", "-proj-", VALUE)],
    ["token", key("ey", "Jhbcdef", ".", "ey", "Jzdwxyz", ".", "abc123")],
    ["private key", key("-----BEGIN RSA PRIV", "ATE KEY-----\n", VALUE, "\n-----END RSA PRIV", "ATE KEY-----")],
  ])("hides a %s", (kind, secret) => {
    expect(createSecrets().hide(`before ${secret} after`)).toBe(`before <hidden: ${kind}> after`);
  });

  it.each([
    [`API_KEY=${VALUE}`, "API_KEY=<hidden: secret>"],
    [`{"client_secret": "${VALUE}"}`, '{"client_secret": "<hidden: secret>"}'],
    [`Authorization: Bearer ${VALUE}`, "Authorization: Bearer <hidden: token>"],
    [`postgres://nora:${VALUE}@db/quiz`, "postgres://nora:<hidden: password>@db/quiz"],
    ["the password is Cards42!, use it", "the password is <hidden: password>, use it"],
    ["пароль: Cards42!", "пароль: <hidden: password>"],
  ])("hides by what stands before it: %s", (text, hidden) => {
    expect(createSecrets().hide(text)).toBe(hidden);
  });

  it.each([
    "commit 3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39",
    "session 5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13",
    "token=5b0e8f52-3c1d-4a7e-9f21-6d8c0b4a7e13",
    "API_KEY=your_api_key_here",
    "const token = readToken(request);",
    "the password is wrong again",
    "token: e-005-world-map",
    "chrome --password-store=basic1 --use-mock-keychain",
    "tokens: 120000, cache tokens: 98000",
  ])("leaves %s", (text) => {
    expect(createSecrets().hide(text)).toBe(text);
  });

  it("are hidden everywhere once one place tells what they are, a tool's result too, and before a line is cut", async () => {
    const text = await textOf([
      claude.typed(`Is ${VALUE} still good?`),
      claude.uses("t1", "Bash", { command: `curl -H "x: ${VALUE}" https://example.com/${"a".repeat(80)}` }),
      claude.result("t1", `API_KEY=${VALUE}`),
      claude.uses("t2", "Bash", { command: `${"echo a; ".repeat(9)} login ${VALUE}` }),
      claude.result("t2", `denied: ${VALUE}`, { error: true }),
    ]);
    expect(text).not.toContain(VALUE.slice(0, 5));
    expect(text).toContain("USER: Is <hidden: secret> still good?");
  });
});
