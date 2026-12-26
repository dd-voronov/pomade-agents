// The small bordered button of a page: 24 px, plain, `primary` or `danger`. Everything else a `<button>` takes, it takes.

import type { ButtonHTMLAttributes, ReactElement } from "react";

import styles from "./Button.module.css";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  /** `primary`: the one thing a page is for; `danger`: what destroys something. */
  kind?: "primary" | "danger";
  "data-testid"?: string;
}

export function Button({ kind, type = "button", ...rest }: ButtonProps): ReactElement {
  return <button type={type} className={kind === undefined ? styles.button : `${styles.button} ${styles[kind]}`} {...rest} />;
}
