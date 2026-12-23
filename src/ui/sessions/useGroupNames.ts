// The names of the Pomade groups the Live now panel's rows work for, from Pomade's project list
// (`project.list`, the `project.read` capability). Asked again when the rows name other groups — Pomade
// sends no event for a new group — and when a project's group changes, which is how a renamed group
// tells: one without a project is asked again only with the next change.

import { useEffect, useState } from "react";
import type { HostClient } from "pomade-kit/sdk";

/** Group names by id; a group Pomade has not named yet is absent. */
export function useGroupNames(host: HostClient, groups: readonly string[]): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const wanted = JSON.stringify([...new Set(groups)].sort());

  useEffect(() => {
    if (wanted === "[]") return;
    let cancelled = false;
    let asked = 0;
    const ask = async (): Promise<void> => {
      const mine = ++asked;
      try {
        const list = await host.project.list();
        if (!cancelled && mine === asked) setNames(new Map(list.groups.map((g) => [g.id, g.name])));
      } catch {
        // The rows show the groups' ids until the next change asks again.
      }
    };
    const subscription = host.events.subscribe("project.updated", () => void ask());
    void ask();
    return () => {
      cancelled = true;
      void subscription.then((s) => s.close()).catch(() => undefined);
    };
  }, [host, wanted]);

  return names;
}
