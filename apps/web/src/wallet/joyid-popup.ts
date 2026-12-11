// JoyID in a popup that keeps its opener: redirect mode refuses to sign a funding transaction.
import {
  authWithPopup,
  buildJoyIDURL,
  isStandaloneBrowser,
  openPopup,
  PopupCancelledError,
  type CredentialKeyType,
  type SignCkbRawTxRequest,
} from "@joyid/common";

export const JOYID_TESTNET_APP_URL = "https://testnet.joyid.dev";
const POPUP_TARGET = "joyid:authorize:popup";
const POPUP_FEATURES = "width=400,height=600,resizable,scrollbars=yes";
const SIGN_PATH = "/sign-ckb-raw-tx";
const SIGN_REPLY_TYPE = "SignCkbRawTx";

export type JoyIdAccount = { readonly address: string; readonly keyType: CredentialKeyType };

export type ConnectResult =
  | { readonly ok: JoyIdAccount }
  | { readonly refuse: "JOYID_POPUP_BLOCKED" | "JOYID_POPUP_UNSUPPORTED" }
  | { readonly cancelled: "JOYID_CANCELLED" };

export type SignOutcome =
  { readonly signed: unknown } | { readonly cancelled: "JOYID_CANCELLED" | "JOYID_DEADLINE" };

export type SigningSession =
  | { readonly refuse: "JOYID_POPUP_BLOCKED" }
  | { readonly outcome: Promise<SignOutcome>; readonly cancel: () => void };

type MessageListener = (event: MessageEvent) => void;

export type PopupHost = {
  readonly open: (url: string, target: string, features: string) => { close: () => void } | null;
  readonly addEventListener: (type: "message", listener: MessageListener) => void;
  readonly removeEventListener: (type: "message", listener: MessageListener) => void;
};

export type SignRequest = Omit<SignCkbRawTxRequest, "joyidAppURL">;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

export function signUrl(request: SignRequest, joyidAppUrl: string): string {
  return buildJoyIDURL({ ...request, joyidAppURL: joyidAppUrl }, "popup", SIGN_PATH);
}

// Opens the popup at once, so it must run inside the tap. popup.closed is never read: Android
// Chrome reports the popup closed while JoyID's fingerprint prompt is up, then the signature comes.
export function openSigningPopup(input: {
  readonly host: PopupHost;
  readonly url: string;
  readonly joyidOrigin: string;
  readonly deadlineMs: number;
}): SigningSession {
  const { host, joyidOrigin } = input;
  const popup = host.open(input.url, POPUP_TARGET, POPUP_FEATURES);
  if (popup === null) return { refuse: "JOYID_POPUP_BLOCKED" };
  let finish: (outcome: SignOutcome) => void = () => undefined;
  const outcome = new Promise<SignOutcome>((resolve) => {
    finish = resolve;
  });
  let isEnded = false;
  const end = (result: SignOutcome): void => {
    if (isEnded) return;
    isEnded = true;
    clearTimeout(timer);
    host.removeEventListener("message", onMessage);
    popup.close();
    finish(result);
  };
  const onMessage: MessageListener = (event) => {
    const data: unknown = event.data;
    if (event.origin !== joyidOrigin || !isRecord(data) || data.type !== SIGN_REPLY_TYPE) return;
    end(data.error ? { cancelled: "JOYID_CANCELLED" } : { signed: data.data });
  };
  const timer = setTimeout(() => {
    end({ cancelled: "JOYID_DEADLINE" });
  }, input.deadlineMs);
  host.addEventListener("message", onMessage);
  return {
    outcome,
    cancel: () => {
      end({ cancelled: "JOYID_CANCELLED" });
    },
  };
}

export function isInstalledApp(): boolean {
  return isStandaloneBrowser();
}

// Wiring only, so no unit test: the popup is opened before any await, then JoyID's runner waits.
export async function connectJoyId(input: {
  readonly joyidAppUrl: string;
  readonly redirectUrl: string;
  readonly name: string;
}): Promise<ConnectResult> {
  const popup = openPopup("");
  if (popup === null) return { refuse: "JOYID_POPUP_BLOCKED" };
  try {
    const account = await authWithPopup(
      {
        redirectURL: input.redirectUrl,
        joyidAppURL: input.joyidAppUrl,
        requestNetwork: "nervos",
        name: input.name,
      },
      { popup },
    );
    return { ok: { address: account.address, keyType: account.keyType } };
  } catch (error) {
    // Converted to an outcome: closing the connect popup is a cancel; anything else is rethrown.
    if (error instanceof PopupCancelledError) return { cancelled: "JOYID_CANCELLED" };
    throw error;
  }
}
