// A real, built Pomade for the specs: launched through Playwright on the sandbox alone (`harness/real-pomade.ts`),
// Pomade's own client, and a stand-in for a Claude-shaped agent.

import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { connectSocket } from "pomade-kit/node";
import type { HostClient } from "pomade-kit/sdk";

import { POMADE_BIN, POMADE_ELECTRON, POMADE_MAIN, outsideSandbox, pomadeEnv } from "../../harness/real-pomade.ts";
import type { Sandbox } from "../../harness/sandbox.ts";

export { requireBuiltPomade } from "../../harness/real-pomade.ts";

/** Launch Pomade on the sandbox; `devApps` are build folders dev-linked for this run. `pomadeHome`
 *  turns its commands on (they are off in a test run without it): Pomade writes its shims into
 *  `<pomadeHome>/bin` and puts that folder first on its terminals' `PATH`. `extra` is more environment for
 *  it: its test hooks. */
export async function launchPomade(sandbox: Sandbox, devApps: string[] = [], pomadeHome?: string, extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; page: Page }> {
  if (pomadeHome !== undefined) await mkdir(pomadeHome, { recursive: true });
  const env = await pomadeEnv(sandbox, { ...(devApps.length > 0 ? { POMADE_DEV_APPS: devApps.join(";") } : {}), ...(pomadeHome === undefined ? {} : { POMADE_MAIN_HOME: pomadeHome, POMADE_HOME: pomadeHome }), ...extra });
  const refused = await outsideSandbox(sandbox.root, env);
  if (refused !== null) throw new Error(`Pomade is not started: ${refused}`);
  const app = await electron.launch({ executablePath: POMADE_ELECTRON, args: [POMADE_MAIN], env });
  const page = await app.firstWindow();
  await page.waitForURL("**/index.html");
  await page.waitForLoadState("domcontentloaded");
  return { app, page };
}

/** `pomade apps <args>` against the sandbox's user data. */
export async function pomadeApps(sandbox: Sandbox, ...args: string[]): Promise<string> {
  return execFileSync(POMADE_BIN, ["apps", ...args], { env: await pomadeEnv(sandbox), encoding: "utf8" });
}

/** A client of the sandbox's Pomade as the command of app `appId`, with the key Pomade issued for it. */
export async function appClient(sandbox: Sandbox, appId: string): Promise<HostClient> {
  const connected = await connectSocket({
    socketPath: sandbox.socketPath,
    appId,
    keyFile: join(sandbox.userData, "app-keys", appId),
    role: "command",
    env: {},
  });
  if (connected.status !== "connected") throw new Error(`could not reach Pomade as ${appId}: ${connected.status}`);
  return connected.host;
}

/** Pomade's own client (the platform key) on the sandbox's Pomade: it calls the app's API. */
export const platformClient = (sandbox: Sandbox): Promise<HostClient> => appClient(sandbox, "pomade");

/** A Claude-shaped stand-in agent writing into the store `store`: ready at once, saying what it was
 *  started with (`AGENT_ARGS[<args>]`); started with `--resume <id>` it says `AGENT_RESUMED <id>` and
 *  goes on in that session; otherwise its first prompt starts a session. Started with `--model`, it
 *  answers that prompt on the model, at the effort `--effort` names. Every prompt it gets is echoed as
 *  `AGENT_GOT: <prompt>`. The prompt
 *  `/show` runs `pomade-agents show --json` as an agent would — from its terminal's `PATH` — into
 *  `<store>/show.json`, and says `AGENT_SHOWED <exit status>`. */
export const STAND_IN_AGENT = (store: string): string => `#!/bin/zsh
current=""
dir="${store}/projects/\${\${PWD:A}//[^a-zA-Z0-9]/-}"
printf '\\e]0;✳ Claude\\a'
echo "AGENT_ARGS[$*]"
model=""
effort=""
for (( i = 1; i < $#; i++ )); do
  if [[ "\${@[i]}" == "--model" ]]; then model="\${@[i+1]}"; fi
  if [[ "\${@[i]}" == "--effort" ]]; then effort="\${@[i+1]}"; fi
done
if [[ "$1" == "--resume" ]]; then
  current="$2"
  echo "AGENT_RESUMED $current"
fi
echo AGENT_READY
while IFS= read -r line; do
  if [[ "$line" == "/exit" ]]; then exit 0; fi
  if [[ "$line" == "/show" ]]; then
    pomade-agents show --json > "${store}/show.json" 2>&1
    echo "AGENT_SHOWED $?"
    continue
  fi
  if [[ -z "$current" ]]; then
    current="$(uuidgen | tr A-Z a-z)"
    mkdir -p "$dir"
    print -r -- "{\\"type\\":\\"user\\",\\"message\\":{\\"role\\":\\"user\\",\\"content\\":\\"$line\\"},\\"origin\\":{\\"kind\\":\\"human\\"},\\"promptSource\\":\\"typed\\",\\"timestamp\\":\\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\\",\\"cwd\\":\\"\${PWD:A}\\",\\"sessionId\\":\\"$current\\"}" >> "$dir/$current.jsonl"
    if [[ -n "$model" ]]; then
      print -r -- "{\\"type\\":\\"assistant\\",\\"effort\\":\\"$effort\\",\\"message\\":{\\"id\\":\\"msg_01\\",\\"model\\":\\"$model\\",\\"role\\":\\"assistant\\",\\"content\\":[{\\"type\\":\\"text\\",\\"text\\":\\"On it.\\"}],\\"usage\\":{\\"input_tokens\\":10,\\"output_tokens\\":5}},\\"timestamp\\":\\"$(date -u +%Y-%m-%dT%H:%M:%S.000Z)\\",\\"cwd\\":\\"\${PWD:A}\\",\\"sessionId\\":\\"$current\\"}" >> "$dir/$current.jsonl"
    fi
  fi
  echo "AGENT_GOT: $line"
done
`;
