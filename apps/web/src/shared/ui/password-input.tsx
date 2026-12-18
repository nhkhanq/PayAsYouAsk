import { useState, type JSX } from "react";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/shared/ui/password-input.module.css";

// Shown, the password is plain text: a phone must not capitalise or correct it.
const OFF = "off";

export function PasswordInput({
  id,
  name,
  autoComplete,
  "aria-describedby": describedBy,
}: {
  readonly id: string;
  readonly name: string;
  readonly autoComplete: "new-password" | "current-password";
  readonly "aria-describedby"?: string;
}): JSX.Element {
  const { t } = useI18n();
  const [isShown, setIsShown] = useState(false);
  return (
    <span className={styles.root}>
      <input
        className={styles.input}
        id={id}
        name={name}
        type={isShown ? "text" : "password"}
        autoComplete={autoComplete}
        autoCapitalize={OFF}
        autoCorrect={OFF}
        spellCheck={false}
        aria-describedby={describedBy}
        required
      />
      <button
        className={styles.toggle}
        type="button"
        aria-controls={id}
        aria-pressed={isShown}
        aria-label={t(isShown ? "password.hide" : "password.show")}
        onClick={() => {
          setIsShown(!isShown);
        }}
      >
        <Icon name={isShown ? "eyeOff" : "eye"} size={20} />
      </button>
    </span>
  );
}
