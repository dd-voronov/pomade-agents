import { describe, expect, it } from "vitest";

import { iconUrl } from "./provider-icon.ts";

describe("a provider's icon", () => {
  it("is a data URL of the SVG, its currentColor the given colour", () => {
    const url = iconUrl('<svg xmlns="http://www.w3.org/2000/svg"><path stroke="currentColor" fill="CurrentColor"/></svg>', "#256d84");
    expect(url.startsWith("data:image/svg+xml,%3Csvg")).toBe(true);
    expect(decodeURIComponent(url)).toBe('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><path stroke="#256d84" fill="#256d84"/></svg>');
  });

  it("keeps nothing that could end the address, and takes a broken character", () => {
    expect(iconUrl('<svg a="#x\'">\ud800</svg>', "red")).not.toMatch(/[<>"#]/);
  });
});
