// One image session per page, kept outside React so leaving the screen never stops a payment.
import { useSyncExternalStore } from "react";
import { fetchQuotes } from "#src/shared/api/service-client.ts";
import { configuredServicePubkey, SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import { startWhenNodeReady } from "#src/features/chat/use-chat-session.ts";
import {
  fetchHoldChannel,
  fetchImageContent,
  fetchImageStatus,
  requestImage,
} from "#src/features/images/image-client.ts";
import {
  channelFunds,
  createImageSession,
  type ImageIntervals,
  type ImageSession,
  type ImageSessionPorts,
  type ImageState,
} from "#src/features/images/image-session.ts";
import { getNodeRuntime } from "#src/shared/node/node-runtime.ts";
import { configuredResellerNode } from "#src/shared/api/reseller-node.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { getPageImageGallery } from "#src/features/images/image-gallery.ts";
import { openWorkspaceTag } from "#src/features/workspaces/page-workspaces.ts";

const workspaceTagOf = (workspaceId: string | undefined): { workspaceId?: string } =>
  workspaceId === undefined ? {} : { workspaceId };

const PAGE_INTERVALS: ImageIntervals = {
  statusPollMs: 2000,
  // Past the service's longest hold (3600 s): by then it has delivered or released the image.
  statusTimeoutMs: 3_660_000,
  quoteRefreshMinMs: 5000,
};

// A hold routed through a reseller needs a final expiry of at least the reseller's
// tlc_expiry_delta, 240 minutes by default (measured on fnn 0.10.1).
const HOLD_FINAL_TLC_EXPIRY_DELTA_MS = 14_400_000n;

const browserFetch: FetchFn = (input, init) => fetch(input, init);

let pageSession: ImageSession | undefined;

function createPagePorts(): ImageSessionPorts {
  const runtime = getNodeRuntime();
  const reseller = configuredResellerNode();
  const servicePubkey = configuredServicePubkey();
  return {
    servicePubkey,
    fetchQuote: () => fetchQuotes(browserFetch, SERVICE_PROXY_PATH),
    requestImage: (request) => requestImage(browserFetch, SERVICE_PROXY_PATH, request),
    readStatus: (hash) => fetchImageStatus(browserFetch, SERVICE_PROXY_PATH, hash),
    fetchImage: (hash, authorization) =>
      fetchImageContent(browserFetch, SERVICE_PROXY_PATH, hash, authorization),
    showImage: (image) => URL.createObjectURL(image),
    keepImage: (item, image) => {
      // Not kept is not lost: the picture stays on screen until the page closes.
      getPageImageGallery()
        .save({
          id: item.id,
          model: item.model,
          prompt: item.prompt,
          createdAtMs: Date.now(),
          blob: image,
          imageType: item.imageType ?? image.type,
          ...(item.receipt === undefined ? {} : { receipt: item.receipt }),
          ...workspaceTagOf(openWorkspaceTag()),
        })
        .catch(() => undefined);
    },
    holdRoute: async () => {
      if ("refuse" in reseller || servicePubkey === undefined) return undefined;
      const resellerPubkey = reseller.ok.pubkey;
      const outpoint = await fetchHoldChannel(browserFetch, SERVICE_PROXY_PATH, resellerPubkey);
      if (outpoint === undefined) return undefined;
      return {
        hops: [{ pubkey: resellerPubkey }, { pubkey: servicePubkey, channel_outpoint: outpoint }],
        finalTlcExpiryDeltaMs: HOLD_FINAL_TLC_EXPIRY_DELTA_MS,
      };
    },
    pay: (input) => {
      const lifecycle = runtime.lifecycle();
      return lifecycle === undefined
        ? Promise.resolve({ wait: "NODE_NOT_READY" })
        : lifecycle.pay(input);
    },
    waitForPayment: (paymentHash) => {
      const ops = runtime.lifecycle()?.channelOps();
      if (ops === undefined) return Promise.resolve({ wait: "NODE_NOT_READY" });
      return ops.waitForPayment(paymentHash);
    },
    readFunds: async () => {
      const ops = runtime.lifecycle()?.channelOps();
      if (ops === undefined || "refuse" in reseller) return undefined;
      return channelFunds(await ops.listChannels({ pubkey: reseller.ok.pubkey }));
    },
    nowMs: Date.now,
    newImageId: () => crypto.randomUUID(),
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    scheduleQuoteRefresh: (run, delayMs) => {
      const timer = setTimeout(run, delayMs);
      return () => {
        clearTimeout(timer);
      };
    },
    intervals: PAGE_INTERVALS,
  };
}

export function getPageImageSession(): ImageSession {
  if (pageSession === undefined) {
    pageSession = createImageSession(createPagePorts());
    startWhenNodeReady(pageSession);
  }
  return pageSession;
}

export function useImageSessionState(session: ImageSession): ImageState {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}
