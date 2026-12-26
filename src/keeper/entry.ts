// The entry of the app's keeper (`backend/keeper.mjs`): `pomade-kit/keeper` in a process of its own, which holds the sessions of the agents the
// app runs itself. The backend starts it and hands it the version the build gave it, which it reports to whoever connects. The socket, the
// app's id and the owner's key are in the environment the backend passes on.

import { runKeeper } from "pomade-kit/keeper";

const version = process.argv[2];

if (version === undefined || version === "") {
  process.stderr.write("keeper: not started: the backend starts it with its version as the argument\n");
  process.exitCode = 1;
} else {
  await runKeeper({ version });
}
