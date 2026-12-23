// An agent provider's icon, shown as an image (`provider-icon.ts`) in the colour of the app's marks. An
// icon that is no picture shows nothing.

import { useMemo, useState, type ReactElement } from "react";

import { iconUrl } from "./provider-icon.ts";
import styles from "./ProviderIcon.module.css";

const markColor = (): string => getComputedStyle(document.documentElement).getPropertyValue("--badge-fg").trim();

export function ProviderIcon({ icon, size }: { icon: string; size: number }): ReactElement | null {
  const url = useMemo(() => iconUrl(icon, markColor()), [icon]);
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === url) return null;
  return <img className={styles.icon} src={url} width={size} height={size} alt="" draggable={false} data-testid="provider-icon" onError={() => setBroken(url)} />;
}
