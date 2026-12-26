// The oldest Pomade the app works with whole: `engines.pomade` in `package.json` says the same (`least-pomade.test.ts`).

export const LEAST_POMADE = "0.6.0";

/** `x.y.z` as numbers; a pre-release (`0.6.0-rc.1`) counts below its release. */
function parts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(version.trim());
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : 0];
}

/** Whether `version` is older than `least`; one that is no version is not known to be. */
export function olderThan(version: string, least: string = LEAST_POMADE): boolean {
  const have = parts(version);
  const need = parts(least);
  if (have === null || need === null) return false;
  const differs = have.findIndex((part, i) => part !== need[i]);
  return differs !== -1 && (have[differs] ?? 0) < (need[differs] ?? 0);
}
