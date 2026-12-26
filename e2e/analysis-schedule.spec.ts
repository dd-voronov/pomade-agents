// Settings › Analysis › When, over the built backend: the switch and the schedule are what Runner's job file says, whoever writes it.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { apiServed, expect, test } from "./fixtures.ts";

const JOB = "Apps/pomade-runner/jobs/session-analysis.md";

test("without Runner the page says so; with it the switch and the editor write the job, and a change made in Runner shows", async ({ page, openShell, pomade, backend, sandbox }) => {
  await apiServed(pomade, backend.output);
  const tab = (await openShell(page)).tabFrame("alpha");
  pomade.fake.openAppTab({ projectId: "alpha", route: "settings" });
  await expect(tab.getByTestId("analysis-off")).toContainText("install Runner");
  /** The page asks anew when it is opened again. */
  const reopen = async (): Promise<void> => {
    await tab.getByTestId("view-roster").click();
    await tab.getByTestId("view-settings").click();
  };

  await mkdir(join(sandbox.workspace, "Apps/pomade-runner"), { recursive: true });
  await reopen();
  const auto = tab.getByTestId("auto");
  await expect(auto).toHaveAttribute("aria-checked", "false");
  await expect(tab.getByTestId("when-time")).toHaveValue("03:00");
  await auto.click();
  await expect(auto).toHaveAttribute("aria-checked", "true");
  const file = join(sandbox.workspace, JOB);
  const job = (): Promise<string> => readFile(file, "utf8").catch(() => "");
  await expect.poll(job).toContain("enabled: true");

  await tab.getByTestId("when-time").fill("4:30");
  await tab.getByTestId("when-time").press("Enter");
  await expect.poll(job).toMatch(/daily:[\s\S]*4:30/);

  await tab.getByTestId("when-open").click();
  await tab.getByTestId("shape-weekly").click();
  await tab.getByTestId("day-mon").click();
  await expect(tab.getByTestId("schedule-words")).toContainText("Mon and Fri at 04:30");
  await page.keyboard.press("Escape");
  await expect.poll(job).toMatch(/weekly:/);
  await expect(tab.getByTestId("when-open")).toHaveText("every Mon and Fri");
  await expect(tab.getByTestId("when-time")).toHaveValue("04:30");

  // The user gives it a schedule in Runner that the editor has no controls for.
  await writeFile(file, (await job()).replace(/ {2}weekly:.*(\n {4}.*)*/, "  daily: { every: 2, at: 6:30 }\n  start: 2026-12-01"));
  await reopen();
  await expect(tab.getByTestId("when-open")).toContainText("06:30");
  await expect(tab.getByTestId("when-time")).toHaveCount(0);
  await tab.getByTestId("when-open").click();
  await expect(tab.getByTestId("schedule-words")).toContainText("It was set in Runner");
});
