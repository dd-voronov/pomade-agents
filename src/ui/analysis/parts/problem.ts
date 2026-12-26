// Why the backend gave no answer or did not do something, in plain words. Its own sentences are meant for the user where it says no
// (`not-ready`, `not-found`, `io-error`, `invalid-params`).

import { HostError, type ErrorCode } from "pomade-kit/sdk";

import { capital } from "./format.ts";

const TOLD: readonly ErrorCode[] = ["not-ready", "not-found", "io-error", "invalid-params"];
const ABSENT: readonly ErrorCode[] = ["app-absent", "app-not-responding"];

/** What stands in a page without its first answer. `what`: "the suggestions"; `problem`: `null` while it is read. */
export function unansweredText(what: string, problem: unknown): { title: string; text: string } {
  if (problem === null) return { title: `Reading ${what}`, text: "This takes a moment." };
  const title = `Could not read ${what}`;
  if (!(problem instanceof HostError)) return { title, text: "The app’s background part gave an answer this page does not understand." };
  if (ABSENT.includes(problem.code)) return { title, text: "The app’s background part is not answering. This page fills in once it does." };
  return { title, text: TOLD.includes(problem.code) ? problem.message : "Something went wrong. This page tries again by itself." };
}

/** The toast after a step that did not go through: `unchanged` ("The suggestion was not accepted.") and why; `title` is for its hover text. */
export function refusalOf(err: unknown, unchanged: string): { text: string; title: string } {
  const title = err instanceof Error ? err.message : String(err);
  const code = err instanceof HostError ? err.code : null;
  const why = code !== null && TOLD.includes(code) ? title : code !== null && ABSENT.includes(code) ? "The app’s background part is not answering." : "Something went wrong.";
  return { text: `${unchanged} ${why}`, title };
}

export const ended = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);
/** A reason of the backend's, which tells agents of "the user", as it is said to them. */
export const toUser = (reason: string): string => reason.trim().replace(/^the user said\b/, "you said");
/** The same as a sentence. */
export const reasonText = (reason: string): string => ended(capital(toUser(reason)));

/** Why nothing is done for a source, as `analysis.ask` tells it (`knowledge: it is …; language: it is …`), without the streams' names and said once. */
export function whyText(why: string): string {
  const parts = why.split(/; (?=(?:knowledge|language|work): )/).map((part) => part.replace(/^(?:knowledge|language|work): /, ""));
  return [...new Set(parts)].map(reasonText).join(" ");
}
