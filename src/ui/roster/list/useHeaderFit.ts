// Fits the Roster's header into the tab. What does not fit goes in this order: This week, the agent
// count, the accounts from the end ("+2" says how many; the first always stays), New agent's label
// (its icon stays), the time after an account's number, then the room inside the account's block and
// the end of a long name (`data-tight`). Parts are marked `data-fit`. Widths are only known once laid
// out, so this measures and hides after every render and resize.

import { useLayoutEffect, type RefObject } from "react";

export function fitHeader(head: HTMLElement): void {
  const parts = (name: string): HTMLElement[] => [...head.querySelectorAll<HTMLElement>(`[data-fit="${name}"]`)];
  const show = (name: string, shown: boolean): void => parts(name).forEach((el) => (el.hidden = !shown));
  // `scrollWidth` lets the last part run over the header's own padding, so the last part's edge tells.
  const over = (): boolean => {
    const edge = head.getBoundingClientRect().right - parseFloat(getComputedStyle(head).paddingRight);
    return (head.lastElementChild?.getBoundingClientRect().right ?? 0) > edge + 0.5;
  };
  const accounts = parts("account");

  for (const name of ["week", "count", "account", "label", "time"]) show(name, true);
  show("more", false);
  head.toggleAttribute("data-tight", false);

  // This week shrinks to an ellipsis before the header overflows: cut is gone.
  if (over() || parts("week").some((el) => el.scrollWidth > el.clientWidth)) show("week", false);
  if (over()) show("count", false);
  for (let n = 1; over() && n < accounts.length; n++) {
    const account = accounts[accounts.length - n];
    if (account !== undefined) account.hidden = true;
    show("more", true);
    for (const more of parts("more")) more.textContent = `+${n}`;
  }
  if (over()) show("label", false);
  if (over()) show("time", false);
  if (over()) head.toggleAttribute("data-tight", true);
}

export function useHeaderFit(head: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    if (head.current !== null) fitHeader(head.current);
  });
  useLayoutEffect(() => {
    const element = head.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => fitHeader(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, [head]);
}
