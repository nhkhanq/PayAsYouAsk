import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "#src/app.tsx";
import { listenForRedeemLinks } from "#src/gift-link.ts";
import { pendingVoucher } from "#src/pending-voucher.ts";
import "#src/styles/fonts.css";
import "#src/styles/tokens.css";
import "#src/styles/global.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error('index.html must contain an element with id "root".');
}

// Before the first render: the redeem screen takes the code when it mounts.
listenForRedeemLinks(window, pendingVoucher);

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
