import {
  formatCkb,
  formatUsdMicrosAsCents,
  isPromptWithinCap,
  PROMPT_MAX_BYTES,
  promptByteLength,
} from "@payasyouask/core";
import { Sender, Welcome } from "@ant-design/x";
import { Button, Card } from "antd";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import {
  IMAGE_ASPECT_RATIOS,
  ratioFromPrompt,
  type ImageAspectRatio,
} from "#src/features/images/aspect-ratio.ts";
import {
  getPageImageGallery,
  type ImageGallery,
  type SavedImage,
} from "#src/features/images/image-gallery.ts";
import type { ImageItem, ImageSession, ImageStatus } from "#src/features/images/image-session.ts";
import {
  getPageImageSession,
  useImageSessionState,
} from "#src/features/images/use-image-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { Spinner } from "#src/shared/ui/loader.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { Popover } from "#src/shared/ui/popover.tsx";
import { ReceiptButton } from "#src/shared/ui/receipt.tsx";
import { fileNameOf } from "#src/shared/documents/markdown-blocks.ts";
import { PromptLabel, SENDER_COMPONENTS, submitTypeOf } from "#src/shared/ui/prompt-input.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { BalanceLine } from "#src/shared/ui/balance-line.tsx";
import composer from "#src/shared/ui/composer.module.css";
import { MenuSelect } from "#src/shared/ui/menu-select.tsx";
import styles from "#src/features/images/ui/images-screen.module.css";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { takeHandoff } from "#src/features/workspaces/handoff.ts";
import { subscribeToNothing } from "#src/shared/lib/subscribe-to-nothing.ts";

export type ImageServices = {
  readonly session: ImageSession;
  readonly gallery?: ImageGallery;
};

type Tone = "paid" | "pending" | "unknown" | "refused";

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
};

const VIDEO_TYPE = "video/mp4";

const imageFileName = (prompt: string, type: string | undefined): string =>
  fileNameOf(prompt, EXTENSIONS[type ?? ""] ?? "png");

const STATUS_VIEW: Readonly<Record<ImageStatus, { key: MessageKey; tone: Tone }>> = {
  paying: { key: "images.state.paying", tone: "pending" },
  "not-yet": { key: "images.state.notYet", tone: "unknown" },
  held: { key: "images.state.held", tone: "pending" },
  generating: { key: "images.state.generating", tone: "pending" },
  unknown: { key: "images.state.unknown", tone: "unknown" },
  delivered: { key: "images.state.delivered", tone: "paid" },
  "fetch-again": { key: "images.state.fetchAgain", tone: "unknown" },
  "not-downloaded": { key: "images.state.notDownloaded", tone: "refused" },
  "not-charged": { key: "images.state.notChargedFailed", tone: "refused" },
  refused: { key: "images.state.refused", tone: "refused" },
  "price-changed": { key: "images.state.priceChanged", tone: "refused" },
};

const CAN_CHECK_AGAIN: ReadonlySet<ImageStatus> = new Set<ImageStatus>([
  "not-yet",
  "unknown",
  "fetch-again",
]);

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: composer.paid,
  pending: composer.pending,
  unknown: composer.unknown,
  refused: composer.refused,
};

const QUOTE_KEYS: Readonly<Record<Exclude<QuoteView["kind"], "ready">, MessageKey>> = {
  loading: "images.priceLoading",
  unavailable: "images.priceUnavailable",
  "not-configured": "images.notConfigured",
};

let pageImageServices: ImageServices | undefined;

function pageServices(): ImageServices {
  pageImageServices ??= { session: getPageImageSession(), gallery: getPageImageGallery() };
  return pageImageServices;
}

export const imageAnchor = (id: string): string => `image-${id}`;

const NO_SAVED: readonly SavedImage[] = [];

function useKeptImages(
  gallery: ImageGallery | undefined,
  shown: readonly ImageItem[],
): readonly ImageItem[] {
  const read = (): readonly SavedImage[] => gallery?.list() ?? NO_SAVED;
  const saved = useSyncExternalStore(gallery?.subscribe ?? subscribeToNothing, read, read);
  const workspaces = useWorkspaces();
  const kept = useMemo(
    () => inWorkspace(saved, workspaces.opened, workspaces.list),
    [saved, workspaces.opened, workspaces.list],
  );
  const urls = useMemo(
    () => new Map(kept.map((image) => [image.id, URL.createObjectURL(image.blob)])),
    [kept],
  );
  useEffect(
    () => () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
    [urls],
  );
  const onScreen = new Set(shown.map((item) => item.id));
  return [...kept]
    .reverse()
    .filter((image) => !onScreen.has(image.id))
    .map((image): ImageItem => {
      const imageUrl = urls.get(image.id);
      return {
        id: image.id,
        model: image.model,
        prompt: image.prompt,
        status: "delivered" as const,
        imageType: image.imageType,
        isSimulated: false,
        ...(imageUrl === undefined ? {} : { imageUrl }),
        ...(image.receipt === undefined ? {} : { receipt: image.receipt }),
      };
    });
}

function statusKey(item: ImageItem): MessageKey {
  if (item.status === "not-charged" && item.notCharged === "CONTENT_REFUSED") {
    return "images.state.notChargedRefused";
  }
  return STATUS_VIEW[item.status].key;
}

const AUTO_RATIO = "auto";
const DEFAULT_RATIO: ImageAspectRatio = "16:9";

const RATIO_KEYS: Readonly<Record<ImageAspectRatio, MessageKey>> = {
  "1:1": "images.ratio.square",
  "16:9": "images.ratio.landscape",
  "9:16": "images.ratio.portrait",
  "4:3": "images.ratio.wide",
  "3:4": "images.ratio.tall",
};

function PriceChip({ quote }: { readonly quote: QuoteView }): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p
        className={classNames(composer.price, quote.kind !== "loading" && composer.priceOff)}
        data-state={quote.kind}
      >
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  const cents = formatUsdMicrosAsCents(quote.quote.priceUsdMicros);
  const isVideo = quote.quote.videoSeconds !== undefined;
  return (
    <div className={composer.price} data-state="ready">
      <span className={composer.priceValue}>
        {t(isVideo ? "images.priceShortVideo" : "images.priceShort", { cents })}
      </span>
      <Popover label={t("images.priceInfo")} icon="info" isIconOnly placement="up">
        <p>
          {t(isVideo ? "images.priceVideo" : "images.price", {
            model: quote.model,
            cents,
            ckb: formatCkb(quote.quote.priceShannons),
            fee: formatCkb(quote.quote.feeShannons),
          })}
        </p>
        {quote.isSimulated ? (
          <span className={composer.tag}>{t("images.priceSimulated")}</span>
        ) : null}
      </Popover>
    </div>
  );
}

function ImageEntry(props: {
  readonly item: ImageItem;
  readonly onCheckAgain: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { item } = props;
  const view = STATUS_VIEW[item.status];
  const isAlert = view.tone === "refused" || view.tone === "unknown";
  const code = item.notCharged ?? item.refusal ?? "";
  const amount = formatCkb(item.holdShannons ?? 0n);
  const isMaking = view.tone === "pending";
  return (
    <li className={styles.entry} data-state={item.status} id={imageAnchor(item.id)}>
      <Card
        className={classNames(styles.card)}
        cover={
          <div className={classNames(styles.frame, isMaking && styles.making)}>
            {item.imageUrl === undefined ? (
              <LogoMark
                size={48}
                mood={isMaking ? "think" : "idle"}
                className={styles.placeholder}
              />
            ) : item.imageType === VIDEO_TYPE ? (
              <video
                className={styles.picture}
                src={item.imageUrl}
                controls
                playsInline
                preload="metadata"
                aria-label={t("images.videoAlt", { prompt: item.prompt })}
              />
            ) : (
              <img
                className={styles.picture}
                src={item.imageUrl}
                alt={t("images.alt", { prompt: item.prompt })}
              />
            )}
            {item.isSimulated ? (
              <span className={classNames(composer.tag, styles.badge)}>
                {t("images.simulated")}
              </span>
            ) : null}
          </div>
        }
      >
        <div className={styles.body}>
          <p className={styles.prompt}>{item.prompt}</p>
          <div
            className={classNames(composer.status, TONE_CLASSES[view.tone])}
            role={isAlert ? "alert" : "status"}
          >
            <p>{t(statusKey(item), { amount, code })}</p>
            {CAN_CHECK_AGAIN.has(item.status) ? (
              <Button size="small" shape="round" onClick={props.onCheckAgain}>
                {t("images.checkAgain")}
              </Button>
            ) : null}
          </div>
          <div className={styles.actions}>
            {item.imageUrl === undefined ? null : (
              <Button
                type="primary"
                shape="round"
                href={item.imageUrl}
                download={imageFileName(item.prompt, item.imageType)}
                data-action="save-image"
              >
                {t(item.imageType === VIDEO_TYPE ? "images.saveVideo" : "images.save")}
              </Button>
            )}
            {item.receipt === undefined ? null : <ReceiptButton receipt={item.receipt} />}
          </div>
        </div>
      </Card>
    </li>
  );
}

export function ImagesScreen({
  services = pageServices(),
}: { readonly services?: ImageServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { session } = services;
  const state = useImageSessionState(session);
  const saved = useKeptImages(services.gallery, state.items);
  const items = [...saved, ...state.items];
  const [handed] = useState(() => takeHandoff("images"));
  const [prompt, setPrompt] = useState(handed?.text ?? "");
  const [ratio, setRatio] = useState<ImageAspectRatio | typeof AUTO_RATIO>(
    IMAGE_ASPECT_RATIOS.find((offered) => offered === handed?.aspectRatio) ?? DEFAULT_RATIO,
  );
  const { quote, funds } = state;
  const isVideo = quote.kind === "ready" && quote.quote.videoSeconds !== undefined;
  const detected = ratioFromPrompt(prompt) ?? "1:1";
  const aspectRatio = ratio === AUTO_RATIO ? detected : ratio;
  const isTooLong = !isPromptWithinCap(prompt);
  const canSend = quote.kind === "ready" && !state.hasPending && prompt.trim() !== "" && !isTooLong;

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("images.title"), brand: BRAND_NAME });
  }, [t]);

  const send = (): void => {
    if (!canSend) return;
    setPrompt("");
    void session.send(prompt, isVideo ? {} : { aspectRatio });
  };

  return (
    <section className={composer.screen}>
      <h1 className={composer.srTitle} tabIndex={-1}>
        {t("images.title")}
      </h1>
      {items.length === 0 ? (
        <div className={composer.welcome}>
          <Welcome
            variant="borderless"
            className={classNames(composer.welcomeCard)}
            title={t("images.hero")}
            description={t("images.empty")}
          />
        </div>
      ) : (
        <ol className={styles.gallery} aria-label={t("images.gallery")}>
          {items.map((item) => (
            <ImageEntry key={item.id} item={item} onCheckAgain={() => void session.checkAgain()} />
          ))}
        </ol>
      )}
      <div className={composer.dock}>
        <PromptLabel
          value={{
            label: t("images.prompt"),
            ...(isTooLong ? { describedBy: "composer-too-long" } : {}),
          }}
        >
          <Sender
            className={classNames(composer.sender)}
            components={SENDER_COMPONENTS}
            value={prompt}
            placeholder={t("images.placeholder")}
            submitType={submitTypeOf()}
            autoSize={{ minRows: 1, maxRows: 6 }}
            onChange={setPrompt}
            onSubmit={send}
            suffix={false}
            footer={(_, { components }) => (
              <div className={composer.senderFoot}>
                <div className={composer.senderTools}>
                  <div className={composer.senderPickers}>
                    {quote.kind === "loading" ? (
                      <span className={composer.modelLoading}>
                        <Spinner size={18} />
                      </span>
                    ) : null}
                    {quote.kind === "ready" && quote.quotes.length > 1 ? (
                      <MenuSelect
                        variant="borderless"
                        size="small"
                        className={classNames(composer.model)}
                        aria-label={t("images.model")}
                        value={quote.model}
                        suffix={<Icon name="chevron" size={14} />}
                        options={quote.quotes.map((listed) => ({
                          value: listed.model,
                          label:
                            listed.videoSeconds === undefined
                              ? listed.model
                              : t("images.videoModel", {
                                  model: listed.model,
                                  seconds: String(listed.videoSeconds),
                                }),
                          hint: t(
                            listed.videoSeconds === undefined
                              ? "images.priceShort"
                              : "images.priceShortVideo",
                            { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) },
                          ),
                        }))}
                        optionRender={(option) => (
                          <span className={composer.modelOption}>
                            <span>{option.data.label}</span>
                            <small>{option.data.hint}</small>
                          </span>
                        )}
                        onChange={(model) => {
                          session.selectModel(model);
                        }}
                      />
                    ) : null}
                    {isVideo ? null : (
                      <MenuSelect
                        variant="borderless"
                        size="small"
                        className={classNames(composer.model)}
                        aria-label={t("images.ratio")}
                        value={ratio}
                        suffix={<Icon name="chevron" size={14} />}
                        options={[
                          { value: AUTO_RATIO, label: t("images.ratio.auto", { ratio: detected }) },
                          ...IMAGE_ASPECT_RATIOS.map((listed) => ({
                            value: listed,
                            label: t(RATIO_KEYS[listed], { ratio: listed }),
                          })),
                        ]}
                        onChange={(picked: ImageAspectRatio | typeof AUTO_RATIO) => {
                          setRatio(picked);
                        }}
                      />
                    )}
                  </div>
                </div>
                <components.SendButton
                  aria-label={t("images.send")}
                  data-action="send"
                  disabled={!canSend}
                  icon={<Icon name="send" size={18} />}
                />
              </div>
            )}
          />
        </PromptLabel>
        {isTooLong ? (
          <p id="composer-too-long" className={composer.tooLong} role="status">
            {t("composer.tooLong", { over: String(promptByteLength(prompt) - PROMPT_MAX_BYTES) })}
          </p>
        ) : null}
        <div className={composer.info}>
          <PriceChip quote={quote} />
          {funds === undefined ? null : <BalanceLine shannons={funds.inChannelShannons} />}
          {funds === undefined || funds.heldShannons === 0n ? null : (
            <p className={styles.held} data-held="">
              {t("images.held", { amount: formatCkb(funds.heldShannons) })}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
