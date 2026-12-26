// `node killed-writing.ts <folder> <n>`: writes rows into the analysis database, `n` of them in each transaction, until it is killed. For
// `database.test.ts`. Between two transactions it waits as long as the last one took: who waits for the file looks at it only now
// and then, and would never find it free on a slow disk. No real writer writes without a pause.

import { setTimeout as pause } from "node:timers/promises";

import { analysisDatabase, inTransaction } from "./database.ts";

const [folder = "", rows = ""] = process.argv.slice(2);
const database = analysisDatabase(folder);
for (let round = 0; ; round += 1) {
  const from = performance.now();
  database.use((db) =>
    inTransaction(db, () => {
      const insert = db.prepare("INSERT INTO suggestions (title, why, strength, text, project, optimised_for, proof, made_at) VALUES ('t', 'w', 'fair', ?, ?, 'speed', '[]', 'now')");
      for (let i = 0; i < Number(rows); i += 1) insert.run("A suggestion, at some length. ".repeat(20), `${process.pid} ${round}`);
    }),
  );
  process.stdout.write(".");
  await pause(Math.max(5, performance.now() - from));
}
