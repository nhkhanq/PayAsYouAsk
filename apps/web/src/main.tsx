import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "#src/app/app.tsx";
import { listenForRedeemLinks } from "#src/features/gift/gift-link.ts";
import { followOldHashLinks } from "#src/shared/address.ts";
import { pendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import "#src/shared/styles/fonts.css";
import "#src/shared/styles/tokens.css";
import "#src/shared/styles/global.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error('index.html must contain an element with id "root".');
}

// Before the first render: the redeem screen takes the code when it mounts.
followOldHashLinks();
listenForRedeemLinks(pendingVoucher);

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
