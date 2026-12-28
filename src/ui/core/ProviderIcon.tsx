// An agent provider's icon, shown as an image (`provider-icon.ts`) in the colour of the text it stands in.
// An icon that is no picture shows nothing.

import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { iconUrl } from "./provider-icon.ts";
import { useTheme } from "./theme.ts";
import styles from "./ProviderIcon.module.css";

export function ProviderIcon({ icon, size }: { icon: string; size: number }): ReactElement | null {
  const image = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string>();
  const theme = useTheme();
  const [broken, setBroken] = useState<string>();
  // The colour is the theme's: read again on each change of it.
  useLayoutEffect(() => {
    if (image.current !== null) setUrl(iconUrl(icon, getComputedStyle(image.current).color));
  }, [icon, theme]);
  if (url !== undefined && broken === url) return null;
  return <img ref={image} className={styles.icon} src={url} width={size} height={size} alt="" draggable={false} data-testid="provider-icon" onError={() => setBroken(url)} />;
}
