import { describe, expect, it } from "vitest";

import { claudeUse, codexUse, isTestRun, toolsLine } from "./tools.ts";

const line = (...uses: ReturnType<typeof claudeUse>[]): string => toolsLine(uses, (text) => text);

describe("tools in one line", () => {
  it("counts files once and names two", () => {
    const edit = (path: string) => claudeUse("Edit", { file_path: path });
    expect(line(edit("/w/a.ts"), edit("/w/a.ts"), edit("/w/b.ts"), edit("/w/c.ts"))).toBe("edited 3 files (a.ts, b.ts (+1))");
  });

  it("names every sub-agent, whom a message went to, and other tools by their short name", () => {
    expect(line(claudeUse("Agent", { description: "Cards" }), claudeUse("Agent", { description: "Lists" }), claudeUse("Agent", { description: "Tests" }))).toBe("started 3 sub-agents: Cards; Lists; Tests");
    expect(line(claudeUse("SendMessage", { to: "Cards", summary: "stop now", message: "a long text" }), claudeUse("mcp__docs__read_page", {}), claudeUse("mcp__docs__read_page", {}), claudeUse("Skill", { skill: "ship" }))).toBe('messaged Cards "stop now"; read_page ×2; skill ship');
  });

  it("gives a command without a description by its beginning", () => {
    expect(line(claudeUse("Bash", { command: `echo ${"a".repeat(200)}` }))).toBe(`ran 1 command: echo ${"a".repeat(74)}…`);
    expect(line(claudeUse("Bash", {}), claudeUse("Read", {}))).toBe("ran 1 command; read 1 file");
  });

  it("finds the commands and the patch in a Codex script", () => {
    expect(codexUse("exec", 'await tools.exec_command({cmd: "npm test"}); await tools.exec_command({"cmd":"git status"})')).toMatchObject({ group: "run", what: ["npm test", "git status"], command: "npm test\ngit status" });
    expect(codexUse("exec", 'apply("*** Begin Patch\\n*** Add File: src/new.ts\\n+x\\n*** End Patch")')).toMatchObject({ group: "edit", what: ["new.ts"] });
    expect(codexUse("shell", '{"command":["bash","-lc","ls"]}')).toMatchObject({ what: ["bash -lc ls"] });
    expect(codexUse("exec_command", "not json")).toMatchObject({ group: "run", what: [""] });
  });
});

describe("a test run", () => {
  it.each(["npm test", "npm run test:unit", "cd /w && npx vitest run src", "AGENTS=1 npx playwright test show", "pnpm e2e", "go test ./...", "cargo test", "python3 -m pytest -q", "npm run lint && npm run test:unit > log 2>&1"])("is %s", (command) => {
    expect(isTestRun(command)).toBe(true);
  });

  it.each(["npm run build", "git commit -m 'npm test passes'", "grep -rn vitest src", "cat e2e/test.log", "cat > a.sh <<'EOF'\nnpm test\nEOF", "ls test", 'echo "npm test"', "code vitest.config.ts"])("is not %s", (command) => {
    expect(isTestRun(command)).toBe(false);
  });
});
