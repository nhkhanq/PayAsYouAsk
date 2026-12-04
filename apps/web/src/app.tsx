import type { JSX } from "react";
import styles from "#src/app.module.css";
import { DropMark } from "#src/components/drop-mark.tsx";

export function App(): JSX.Element {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <DropMark />
        <span className={styles.wordmark} translate="no">
          PayAsYouAsk
        </span>
      </header>
      <main className={styles.main}>
        <h1 className={styles.title}>Pay only for what you ask.</h1>
        <p className={styles.lead}>
          Every top AI model, a few cents per use. No card, no subscription, no shared account.
        </p>
        <ul className={styles.points}>
          <li>Each message is paid on its own over Fiber Network, from a channel you own.</li>
          <li>Images are charged only when they are delivered.</li>
          <li>Buy a voucher from a reseller near you, and redeem it in the app.</li>
        </ul>
        <p className={styles.note} role="note">
          Preview build for the Fiber Network Product Hackathon. This page does not move money.
        </p>
      </main>
    </div>
  );
}
