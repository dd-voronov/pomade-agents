import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { STEPS_FOLDER, pathInside } from "./steps-folder.ts";

let root: string;
let folder: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "pa-steps-")));
  folder = join(root, "steps");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("pathInside", () => {
  it("takes what is inside, there or not yet, and by a relative path too", () => {
    expect(pathInside(folder, join(folder, "5"))).toBe(join(folder, "5"));
    mkdirSync(join(folder, "5"), { recursive: true });
    writeFileSync(join(folder, "5/result.json"), "{}");
    for (const path of [join(folder, "5/result.json"), `${folder}/6/../5/result.json`, relative(process.cwd(), join(folder, "5/result.json"))]) expect(pathInside(folder, path)).toBe(join(folder, "5/result.json"));
  });

  it("takes nothing outside: the folder itself, one that only begins like it, or by way of ..", () => {
    for (const path of [folder, `${folder}-2/5`, join(root, "5"), `${folder}/../5`, `${folder}/5/../../5`, "/", "result.json"]) expect(pathInside(folder, path), path).toBeNull();
  });

  it("takes nothing a link leads out to: a file, a folder above it, or a link to what is not there", () => {
    mkdirSync(join(root, "away"));
    writeFileSync(join(root, "away/there.json"), "{}");
    mkdirSync(folder);
    symlinkSync(join(root, "away"), join(folder, "out"));
    symlinkSync(join(root, "away/there.json"), join(folder, "file.json"));
    symlinkSync(join(root, "away/new.json"), join(folder, "nowhere.json"));
    for (const path of ["out", "out/there.json", "out/new/deep.json", "file.json", "nowhere.json"]) expect(pathInside(folder, join(folder, path)), path).toBeNull();
    mkdirSync(join(folder, "5"));
    symlinkSync(join(folder, "5"), join(folder, "again"));
    expect(pathInside(folder, join(folder, "again/x.json"))).toBe(join(folder, "5/x.json"));
  });

  it("takes nothing when the folder is a link itself; what is above it may be one", () => {
    mkdirSync(join(root, "away"));
    symlinkSync(join(root, "away"), folder);
    expect(pathInside(folder, join(folder, "5"))).toBeNull();
    symlinkSync(root, `${root}-link`);
    try {
      expect(pathInside(join(`${root}-link`, "new"), join(root, "new/5"))).toBe(join(root, "new/5"));
    } finally {
      rmSync(`${root}-link`);
    }
  });

  it("knows the steps' folder by the path of /tmp and by its real one", () => {
    const real = join(realpathSync("/tmp"), "pomade-analysis/none/x.json");
    for (const path of [`${STEPS_FOLDER}/none/x.json`, real]) expect(pathInside(STEPS_FOLDER, path)).toBe(real);
  });
});
