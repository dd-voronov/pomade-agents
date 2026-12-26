import { describe, expect, it } from "vitest";

import { DOCUMENT_MAX_BYTES } from "../../../shared/language.ts";
import { fileProblem } from "./documents-model.ts";

describe("a file", () => {
  it("is taken by its kind and size, else it is said why not", () => {
    expect(fileProblem({ name: "Offer.DOCX", size: 10 })).toBeNull();
    expect(fileProblem({ name: "photo.png", size: 10 })).toBe("“photo.png” was not added: only Word, RTF, ODT, PDF, Markdown and text files are read.");
    expect(fileProblem({ name: ".md", size: 10 })).toContain("only Word");
    expect(fileProblem({ name: "a.md", size: DOCUMENT_MAX_BYTES + 1 })).toBe("“a.md” was not added: it is larger than 10 MB.");
    expect(fileProblem({ name: "a.md", size: 0 })).toBe("“a.md” was not added: it is empty.");
    expect(fileProblem({ name: `${"long ".repeat(20)}.png`, size: 1 })).toContain("…”");
  });
});
