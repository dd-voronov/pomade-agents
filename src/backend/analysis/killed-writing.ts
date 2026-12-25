// `node killed-writing.ts <folder> <n>`: writes rows into the analysis database, `n` of them in each transaction, until it is killed. For
// `database.test.ts`. Between two transactions it lets another process have its turn, as no real writer writes without a pause.

import { setTimeout as pause } from "node:timers/promises";

import { analysisDatabase, inTransaction } from "./database.ts";

const [folder = "", rows = ""] = process.argv.slice(2);
const database = analysisDatabase(folder);
for (let round = 0; ; round += 1) {
  database.use((db) =>
    inTransaction(db, () => {
      const insert = db.prepare("INSERT INTO suggestions (title, why, strength, text, project, optimised_for, proof, made_at) VALUES ('t', 'w', 'fair', ?, ?, 'speed', '[]', 'now')");
      for (let i = 0; i < Number(rows); i += 1) insert.run("A suggestion, at some length. ".repeat(20), `${process.pid} ${round}`);
    }),
  );
  process.stdout.write(".");
  await pause(5);
}
