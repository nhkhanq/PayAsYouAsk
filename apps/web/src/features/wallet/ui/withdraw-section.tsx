import { Button, Input, Modal, Typography } from "antd";
import { formatCkb, parseCkb } from "@payasyouask/core";
import type { Script } from "@payasyouask/fiber";
import { type JSX, type SubmitEvent, useEffect, useRef, useState } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import { channelFunds } from "#src/features/images/image-session.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import {
  sweepOnChain,
  type SweepOutcome,
  type SweepRefusalCode,
  waitForSweep,
} from "#src/features/wallet/sweep.ts";
import {
  type AddressRefusalCode,
  parseWithdrawAddress,
} from "#src/features/wallet/withdraw-address.ts";
import {
  resumeWithdrawal,
  type WithdrawalResult,
  withdrawChannel,
  type WithdrawRefusalCode,
} from "#src/features/wallet/withdraw.ts";
import { formField } from "#src/features/wallet/ui/result.tsx";
import { snapshotOf } from "#src/features/wallet/ui/wallet-screen.tsx";
import {
  PartResult,
  SweepResult,
  WithdrawResult,
} from "#src/features/wallet/ui/withdraw-result.tsx";
import { plainCkb, type WalletServices } from "#src/features/wallet/wallet-services.ts";

export type WithdrawState =
  | { readonly kind: "idle" | "closing" | "error" }
  | {
      readonly kind: "refused";
      readonly code: WithdrawRefusalCode | AddressRefusalCode | "AMOUNT_INVALID";
    }
  | { readonly kind: "result"; readonly result: WithdrawalResult; readonly address: string };

export type SweepState =
  | { readonly kind: "idle" | "sending" | "error" }
  | { readonly kind: "refused"; readonly code: SweepRefusalCode | AddressRefusalCode }
  | { readonly kind: "outcome"; readonly outcome: SweepOutcome };

// Read again after each withdrawal or sweep result.
function useOnChainShannons(
  services: WalletServices,
  withdraw: WithdrawState,
  sweep: SweepState,
): bigint | undefined {
  const [shannons, setShannons] = useState<bigint>();
  useEffect(() => {
    let isCurrent = true;
    const read = async (): Promise<void> => {
      try {
        const stored = await services.store.load();
        if (stored === undefined) return;
        const shannonsRead = await services.sweepPort(stored.keys.ckbKey).onChainShannons();
        if (isCurrent) setShannons(shannonsRead);
      } catch {
        // Left unknown: the amount is shown only once it could be read.
      }
    };
    void read();
    return () => {
      isCurrent = false;
    };
  }, [services, withdraw, sweep]);
  return shannons;
}

export function WithdrawSection(props: {
  readonly services: WalletServices;
  readonly status: NodeStatus;
}): JSX.Element {
  const { services, status } = props;
  const { t } = useI18n();
  const setup = services.setup ?? getPageRedeemSetup();
  const setupState = useRedeemSetupState(setup);
  const formRef = useRef<HTMLFormElement>(null);
  // The amount field stays uncontrolled; Max fills it by mounting it again with the balance.
  const [amountFill, setAmountFill] = useState({ key: 0, value: "" });
  const [withdraw, setWithdraw] = useState<WithdrawState>({ kind: "idle" });
  const [sweep, setSweep] = useState<SweepState>({ kind: "idle" });
  // Asked before a channel is closed: a close cannot be undone. Without an amount it takes the
  // whole balance; with one, the channel opens again with the rest.
  const [toConfirm, setToConfirm] = useState<{
    readonly script: Script;
    readonly address: string;
    readonly partShannons?: bigint;
  }>();
  const inChannelShannons =
    "phase" in status && status.phase !== "starting" && status.channels.length > 0
      ? channelFunds(status.channels).inChannelShannons
      : undefined;
  const onChainShannons = useOnChainShannons(services, withdraw, sweep);

  // A timeout is polled again, never closed or sent a second time.
  useEffect(() => {
    if (withdraw.kind !== "result" || withdraw.result.outcome !== "timeout") return;
    const ops = services.channelOps();
    if (ops === undefined) return;
    const controller = new AbortController();
    const { channelId } = withdraw.result;
    const delayMs = services.intervals.resumeDelayMs;
    resumeWithdrawal({ ops, channelId, delayMs, signal: controller.signal })
      .then((result) => {
        setWithdraw({ ...withdraw, result });
      })
      .catch(() => {
        // Ended by unmount, or a read that failed: the timeout message stays.
      });
    return () => {
      controller.abort();
    };
  }, [services, withdraw]);

  useEffect(() => {
    if (sweep.kind !== "outcome" || sweep.outcome.outcome !== "timeout") return;
    const controller = new AbortController();
    void (async () => {
      try {
        const stored = await services.store.load();
        if (stored === undefined) return;
        const outcome = await waitForSweep({
          port: services.sweepPort(stored.keys.ckbKey),
          txHash: sweep.outcome.txHash,
          intervals: services.intervals.sweep,
          signal: controller.signal,
        });
        setSweep({ kind: "outcome", outcome });
      } catch {
        // Ended by unmount, or a read that failed: the timeout message stays.
      }
    })();
    return () => {
      controller.abort();
    };
  }, [services, sweep]);

  async function readAddress(): Promise<
    { readonly ok: Script; readonly address: string } | { readonly refuse: AddressRefusalCode }
  > {
    const address = formRef.current === null ? "" : formField(formRef.current, "address").trim();
    const parsed = await parseWithdrawAddress(address, services.ckbClient());
    return "ok" in parsed ? { ok: parsed.ok, address } : parsed;
  }

  const isPolling =
    (withdraw.kind === "result" && withdraw.result.outcome === "timeout") ||
    (sweep.kind === "outcome" && sweep.outcome.outcome === "timeout");
  // A partial withdrawal, a merge or a redemption moves the key's money: nothing else may now.
  const isSetupRunning = setupState.kind === "working" || setupState.kind === "unknown";
  const isBusy =
    withdraw.kind === "closing" || sweep.kind === "sending" || isPolling || isSetupRunning;
  // Read by the confirm dialog's handler, which can outlive the render it was made in.
  const isBusyRef = useRef(isBusy);
  useEffect(() => {
    isBusyRef.current = isBusy;
  }, [isBusy]);
  const canSweep = onChainShannons !== undefined && onChainShannons > 0n;

  // The address and the amount are checked first; the channel is closed only once the user
  // confirms. No amount, or all of it, is a withdrawal of everything.
  async function askWithdraw(): Promise<void> {
    if (isBusy) return;
    const amountText = formRef.current === null ? "" : formField(formRef.current, "amount").trim();
    const partShannons = amountText === "" ? undefined : parseCkb(amountText);
    if (amountText !== "" && (partShannons === undefined || partShannons === 0n)) {
      setWithdraw({ kind: "refused", code: "AMOUNT_INVALID" });
      return;
    }
    const parsed = await readAddress();
    if ("refuse" in parsed) {
      setWithdraw({ kind: "refused", code: parsed.refuse });
      return;
    }
    setWithdraw({ kind: "idle" });
    const isPart =
      partShannons !== undefined &&
      (inChannelShannons === undefined || partShannons < inChannelShannons);
    setToConfirm({
      script: parsed.ok,
      address: parsed.address,
      ...(isPart ? { partShannons } : {}),
    });
  }

  async function startWithdraw(confirmed: {
    readonly script: Script;
    readonly address: string;
  }): Promise<void> {
    if (isBusyRef.current) return;
    isBusyRef.current = true;
    setWithdraw({ kind: "closing" });
    try {
      const parsed = { ok: confirmed.script, address: confirmed.address };
      const ops = services.channelOps();
      if (ops === undefined) {
        setWithdraw({ kind: "refused", code: "WITHDRAW_NO_CHANNEL" });
        return;
      }
      const result = await withdrawChannel({
        ops,
        snapshot: snapshotOf(status),
        closeScript: parsed.ok,
      });
      setWithdraw(
        "refuse" in result
          ? { kind: "refused", code: result.refuse }
          : { kind: "result", result, address: parsed.address },
      );
    } catch {
      // Converted to a message: a close that was asked for is polled, never thrown, so a throw
      // means nothing was closed.
      setWithdraw({ kind: "error" });
    }
  }

  async function startSweep(): Promise<void> {
    if (isBusy) return;
    setSweep({ kind: "sending" });
    try {
      const parsed = await readAddress();
      if ("refuse" in parsed) {
        setSweep({ kind: "refused", code: parsed.refuse });
        return;
      }
      const stored = await services.store.load();
      if (stored === undefined) {
        setSweep({ kind: "refused", code: "SWEEP_NOTHING_TO_SEND" });
        return;
      }
      const ops = services.channelOps();
      const result = await sweepOnChain({
        port: services.sweepPort(stored.keys.ckbKey),
        to: parsed.ok,
        channels: ops && (await ops.listChannels({ include_closed: true })),
        loadSetup: () => services.store.loadSetup(),
        intervals: services.intervals.sweep,
      });
      setSweep(
        "refuse" in result
          ? { kind: "refused", code: result.refuse }
          : { kind: "outcome", outcome: result },
      );
    } catch {
      // Converted to a message: every throw comes before the transaction was sent.
      setSweep({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="withdraw-title">
      <h2 className={styles.sectionTitle} id="withdraw-title">
        {t("withdraw.title")}
      </h2>
      <p className={styles.note}>{t("withdraw.lead")}</p>
      {inChannelShannons === undefined ? null : (
        <p className={styles.note} data-withdraw-amount="">
          {t("withdraw.amount", { amount: formatCkb(inChannelShannons) })}
        </p>
      )}
      <form
        ref={formRef}
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void askWithdraw();
        }}
      >
        <label className={styles.label} htmlFor="withdraw-address">
          {t("withdraw.address")}
        </label>
        <Input
          id="withdraw-address"
          name="address"
          placeholder={t("withdraw.addressPlaceholder")}
          autoComplete="off"
          spellCheck={false}
          translate="no"
          required
        />
        <label className={styles.label} htmlFor="withdraw-amount">
          {t("withdraw.amountLabel")}
        </label>
        <div className={styles.amountRow}>
          <Input
            key={amountFill.key}
            id="withdraw-amount"
            name="amount"
            inputMode="decimal"
            defaultValue={amountFill.value}
            placeholder={t("withdraw.amountPlaceholder")}
            autoComplete="off"
            suffix={t("withdraw.amountUnit")}
          />
          <Button
            data-action="withdraw-max"
            disabled={inChannelShannons === undefined || isBusy}
            onClick={() => {
              if (inChannelShannons === undefined) return;
              setAmountFill({ key: amountFill.key + 1, value: plainCkb(inChannelShannons) });
            }}
          >
            {t("withdraw.max")}
          </Button>
        </div>
        <p className={styles.note}>{t("withdraw.amountHint")}</p>
        <Button type="primary" htmlType="submit" disabled={isBusy}>
          {t("withdraw.submit")}
        </Button>
        {canSweep && (
          <>
            <p className={styles.note} data-on-chain-shannons={String(onChainShannons)}>
              {t("sweep.lead", { amount: formatCkb(onChainShannons).replace(/ CKB$/, "") })}
            </p>
            <Button
              disabled={isBusy}
              onClick={() => {
                void startSweep();
              }}
            >
              {t("sweep.submit")}
            </Button>
          </>
        )}
      </form>
      <WithdrawResult state={withdraw} />
      <PartResult state={setupState} setup={setup} />
      <SweepResult state={sweep} />
      <Modal
        open={toConfirm !== undefined}
        title={
          toConfirm?.partShannons === undefined
            ? t("withdraw.confirmTitle")
            : t("withdraw.partConfirmTitle", { amount: formatCkb(toConfirm.partShannons) })
        }
        okText={
          toConfirm?.partShannons === undefined
            ? t("withdraw.confirmYes")
            : t("withdraw.partConfirmYes", { amount: formatCkb(toConfirm.partShannons) })
        }
        cancelText={t("withdraw.confirmNo")}
        okButtonProps={WITHDRAW_CONFIRM_BUTTON}
        centered
        destroyOnHidden
        onOk={() => {
          const confirmed = toConfirm;
          setToConfirm(undefined);
          if (confirmed === undefined || isBusyRef.current) return;
          const { partShannons, script, address } = confirmed;
          if (partShannons === undefined) {
            void startWithdraw(confirmed);
            return;
          }
          setWithdraw({ kind: "idle" });
          void setup.withdrawPart({ amountShannons: partShannons, to: script, address });
        }}
        onCancel={() => {
          setToConfirm(undefined);
        }}
      >
        <Typography.Paragraph>
          {toConfirm?.partShannons === undefined
            ? t("withdraw.confirmBody", {
                amount: inChannelShannons === undefined ? "" : formatCkb(inChannelShannons),
              })
            : t("withdraw.partConfirmBody", {
                amount: formatCkb(toConfirm.partShannons),
                left:
                  inChannelShannons === undefined
                    ? ""
                    : formatCkb(inChannelShannons - toConfirm.partShannons),
              })}
        </Typography.Paragraph>
        <Typography.Paragraph className={classNames(styles.address)} copyable>
          {toConfirm?.address ?? ""}
        </Typography.Paragraph>
      </Modal>
    </section>
  );
}

const WITHDRAW_CONFIRM_BUTTON = { danger: true, "data-action": "confirm-withdraw" } as const;
