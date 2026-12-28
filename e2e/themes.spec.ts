// Pomade's theme on the app's pages: its colours are taken at once, also from one dark theme to another, by the page and by what is drawn
// from a colour that was read; a panel leaves its page to Pomade, a tab paints its own.

import type { Locator } from "@playwright/test";
import { createTestProvider } from "pomade-kit/fake-host";
import type { ThemeInfo } from "pomade-kit/sdk";

import { apiServed, expect, test } from "./fixtures.ts";
import { ROSTER_PROJECTS } from "./roster-fixtures.ts";

const theme = (id: string, tokens: Record<string, string>): ThemeInfo => ({ id, name: id, base: "dark", tokens });
const PLUM = theme("plum", { "--panel-raised": "#1a1029", "--bg": "#120b1f", "--text": "#f1e9ff", "--badge-fg": "#ff4fb0" });
const COFFEE = theme("coffee", { "--panel-raised": "#271f1a", "--bg": "#1f1814", "--text": "#efe4d6", "--badge-fg": "#dd8a5c" });

const NONE = "rgba(0, 0, 0, 0)";
/** Every colour that is not the page's own, of what fills the page from its top to its end. */
const filling = (html: Locator): Promise<string[]> =>
  html.evaluate((root) =>
    [root, ...root.querySelectorAll("*")]
      .filter((el) => el.getBoundingClientRect().height >= window.innerHeight && el.getBoundingClientRect().width >= window.innerWidth)
      .map((el) => getComputedStyle(el).backgroundColor),
  );

test.use({ pomadeSeed: { projects: ROSTER_PROJECTS, activeProject: "agents" } });

test("a theme reaches the panel, the tab and a provider's icon, and so does the next one", async ({ page, openShell, pomade, backend }) => {
  pomade.fake.setTheme(PLUM);
  await apiServed(pomade, backend.output);
  await createTestProvider({ projectId: "pomade" }).reportAgent(pomade.fake);
  const shell = await openShell(page);
  await shell.panel.getByTestId("open-roster").click();
  const tab = shell.tabFrame("agents");
  const icon = tab.getByTestId("provider-icon").first();
  await expect(icon).toBeVisible();
  const [panelRoot, tabRoot] = [shell.panel.locator("html"), tab.locator("html")];
  await expect(shell.panel.getByTestId("open-roster")).toBeVisible();

  const wears = async ({ text, ground, icon: color }: { text: string; ground: string; icon: string }): Promise<void> => {
    for (const root of [panelRoot, tabRoot]) {
      await expect(root).toHaveAttribute("data-theme", "dark");
      await expect(root).toHaveCSS("color-scheme", "dark");
      await expect(root.locator("body")).toHaveCSS("color", text);
    }
    expect(new Set(await filling(panelRoot))).toEqual(new Set([NONE]));
    await expect(tabRoot.locator("body")).toHaveCSS("background-color", ground);
    await expect(icon).toHaveCSS("color", color);
    await expect(icon).toHaveAttribute("src", new RegExp(encodeURIComponent(color).replace(/[()]/g, "\\$&")));
  };
  await wears({ text: "rgb(241, 233, 255)", ground: "rgb(26, 16, 41)", icon: "rgb(255, 79, 176)" });
  pomade.fake.setTheme(COFFEE);
  await wears({ text: "rgb(239, 228, 214)", ground: "rgb(39, 31, 26)", icon: "rgb(221, 138, 92)" });
  // A Pomade that says only light or dark: the app's own dark.
  pomade.fake.setTheme("dark");
  await wears({ text: "rgb(228, 233, 237)", ground: "rgb(30, 35, 40)", icon: "rgb(79, 184, 216)" });
});
