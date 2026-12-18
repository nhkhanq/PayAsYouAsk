# deploy

Hosting for the testnet demo on one server: the service's Fiber node and a reseller's Fiber node, the service, the
reseller kit, and the web app, all run by pm2 as an ordinary user. An nginx in front terminates TLS for two names: the
app name and a node name that gives browsers a `wss` address for the reseller's node. Secrets come from files outside
the repository; nothing secret is committed.

| File                   | What                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `ecosystem.config.cjs` | The five pm2 processes                                                                           |
| `run-fnn.sh`           | Runs one `fnn` 0.10.1 node from `$PAYASYOUASK_HOME/<name>`                                       |
| `web-server.mjs`       | Serves `apps/web/dist` with `Document-Isolation-Policy`; proxies `/ckb`, `/service`, `/reseller` |
| `serve-web.mjs`        | The server itself: limits per client, proxy to the configured hosts only                         |

## Layout outside the repository

`$PAYASYOUASK_HOME` (default `~/payasyouask`), every file mode 600:

```
bin/fnn                    fnn 0.10.1
service/, reseller-a/      each node's config.yml, ckb/key, fiber/sk and store
env/fnn.env                FIBER_SECRET_KEY_PASSWORD
env/service.env            the service's settings (apps/service/README.md)
env/reseller.env           the reseller kit's settings (apps/reseller/README.md)
env/web.env                WEB_PORT, WEB_DIST, CKB_RPC_URL, SERVICE_URL, RESELLER_URL,
                           CKB_RATE_LIMIT (default 300) per CKB_RATE_WINDOW_SEC (default 60),
                           APP_RATE_LIMIT (default 600) per APP_RATE_WINDOW_SEC (default 60),
                           PAGE_RATE_LIMIT (default 1200) per PAGE_RATE_WINDOW_SEC (default 60)
wallets/voucher-a.key      the reseller's voucher wallet key
data/                      usage, served tokens, credit, vouchers, fee ledger;
                           data/shares holds shared apps (SHARE_DIR), one file each, 7 days
```

Both nodes keep their RPC on `127.0.0.1`. Their P2P port accepts plain TCP and WebSocket on the same address.

Every page is sent with `Document-Isolation-Policy: isolate-and-require-corp`, a content security policy, and never
`Cross-Origin-Opener-Policy`, which would cut the JoyID pop-up off from the page. The policy allows what fiber-js needs:
a worker made from a blob, WebAssembly, and `wss` peers on any host. `/ckb` answers `429` with `Retry-After` to a client
that passes `CKB_RATE_LIMIT` requests in one window, and `/service` and `/reseller` each to one that passes
`APP_RATE_LIMIT`. A client is told apart by `CF-Connecting-IP`, else its socket address.

Every screen has its own path (`/chat`, `/wallet`), listed in `apps/web/src/shared/routes.ts`, and gets `index.html`.
A path that is neither a screen nor a file answers `404` with the same page, which shows "Page not found".

`/preview.html` is the one page sent without `Document-Isolation-Policy`: the app builder runs the apps it writes there,
in a frame sandboxed without `allow-same-origin`, and its own policy (`sandbox` plus `frame-ancestors 'self'`) lets
those apps load packages from esm.sh. A shared app, `/service/v1/shares/<id>`, is passed through with the service's own
sandboxing policy and no isolation header.

## Reseller node

`fnn/reseller.config.yml` is the reseller node's configuration, each value explained, with no secret in it. The
commission is the routing fee on the channel to the service, set once the channel is open:

```bash
curl -s -X POST 127.0.0.1:8277 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,
  "method":"update_channel","params":[{"channel_id":"<id>","tlc_fee_proportional_millionths":"0x186a0"}]}'
```

`0x186a0` is 100000 parts per million, a 10% commission; `list_channels` shows it as `tlc_fee_proportional_millionths`.

## Build and start

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @payasyouask/web build   # reads apps/web/.env.production.local (VITE_*)
pm2 start deploy/ecosystem.config.cjs
pm2 save
```

## Real models

With `PROVIDER_OPENROUTER_API_KEY` in `env/service.env`, the service offers the real chat and image models and no
simulated one. The demo is on testnet, so its payments have no value while every use costs the provider in real money:
bound the spending before turning it on.

- Give the OpenRouter key a credit limit in OpenRouter's settings, so it stops when the limit is spent. Below
  `PROVIDER_CREDIT_FLOOR_USD` (default $0.50) of credit the service pauses new uses until the account is topped up,
  so no one pays for a use the provider would refuse. OpenRouter's automatic top-up (Settings, Credits) refills the
  account from a saved card below a threshold; it does not raise the key's own limit, which still pauses the service
  when spent.
- Set `GLOBAL_DAILY_CAP`, `MODEL_DAILY_CAPS` (for example `flux-3:30,claude-sonnet-5.5:200`) and
  `FREE_TRY_DAILY_CAP` in `env/service.env`; a free try uses `claude-haiku-5.5`.
- Set `MODERATION_PROVIDER` with its key so prompts are checked before any charge.
- Set `GEMINI_API_KEYS` (Google API keys, comma-separated) to answer Gemini models through Google first, OpenRouter
  second (`apps/service/README.md`, Gemini direct). With `FREE_TRY_MODEL=gemini-3.5-flash-lite`, free tries cost
  nothing while a free-tier key has quota.
- The model catalog adds OpenRouter's newest models on its own, some at up to 11 US cents a use: `MODEL_DAILY_CAP`
  bounds each model per day, `MODEL_BLOCKLIST` keeps one off, and `MODEL_AUTO_UPDATE=off` keeps the curated list only
  (`apps/service/README.md`, Model catalog). Run `smoke:catalog` (free) to see what it would offer.
- Videos (`grok-video-lite`, `veo-3.1-lite`, `veo-3.1-fast`, 9.6 to 48 US cents a clip) are offered with the same key;
  `VIDEO_DAILY_CAP` (default 10 per model a day) bounds them, and `MODEL_BLOCKLIST` does not apply to them.
- Paid tools for agents (`/v1/tools`: `fetch-page`, `summarize-page`, `ckb-price`) are on by default; the service
  then fetches public web pages that callers name. `TOOL_DAILY_CAP=0` turns them off. An agent reaches them through
  `payasyouask-mcp` (`apps/agent-cli/README.md`).
- Run `smoke:chat` and `smoke:image` once with the key (`apps/service/README.md`), then `pm2 restart service`.

## nginx

Both names need a TLS certificate. Behind Cloudflare, use the proxied (orange) record and the "Full (strict)" mode.

App name, everything to the web server:

```nginx
location / {
    proxy_pass http://127.0.0.1:8095;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_buffering off;          # chat answers stream
    proxy_read_timeout 600s;
}
```

Node name, WebSocket to the reseller node's P2P port:

```nginx
location / {
    proxy_pass http://127.0.0.1:8278;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

A browser then dials `/dns4/<node name>/tcp/443/wss/p2p/<reseller peer id>`, the value of `VITE_RESELLER_NODE_ADDRESS`.

## Not guaranteed

- The web server passes `CF-Connecting-IP` (or the TCP peer) as `X-Forwarded-For`, which the service reads through
  `CLIENT_ADDRESS_HEADER`. A caller who reaches the server without passing through Cloudflare can set that header.
- Without a `PROVIDER_<NAME>_API_KEY`, the service offers only the simulated `test-model` and `test-image-model`,
  labelled as such.
- A shared app is checked by the moderation model on its visible text only, once, when it is shared; its scripts are
  not reviewed. It runs sandboxed, with no origin, and is labelled as made by a user.
