# @payasyouask/web

The PayAsYouAsk user app: React and Vite, installable as a PWA. Users redeem vouchers, pay for each AI use from a one-way
Fiber channel their in-page node opens, see a receipt for every use, back up their keys and withdraw. Today it shows a
placeholder page; the app is built from 4 December.

## Run

From the repository root:

```sh
pnpm install
pnpm dev        # http://localhost:5173
pnpm check      # format, lint, typecheck, test, build
```

Copy `.env.example` to `.env.local` and set `CKB_RPC_URL` to let the page reach a CKB node at `/ckb`.

## Hosting requirements

- Every page is served with `Document-Isolation-Policy: isolate-and-require-corp`, and never with
  `Cross-Origin-Opener-Policy`.

  The in-browser Fiber node needs shared memory, which browsers only give a cross-origin-isolated page.
  `Cross-Origin-Opener-Policy` would also isolate it, but it cuts a wallet popup (JoyID) off from the page, so the
  wallet could no longer return a signature. The dev and preview servers send the header; a production host must
  send it too. Browsers without `Document-Isolation-Policy` support (today, Chromium-based browsers have it) load
  the page without isolation, and the in-browser node cannot start there.

- A CKB RPC reachable from the page: a same-origin proxy at `/ckb`, or an RPC that sends CORS headers.
- Every Fiber node the page connects to is reachable over `wss`.

## Layout

| Path                           | What                                                               |
| ------------------------------ | ------------------------------------------------------------------ |
| `src/main.tsx`                 | Entry point                                                        |
| `src/app.tsx`                  | Top-level screen (placeholder)                                     |
| `src/components/drop-mark.tsx` | The PayAsYouAsk mark                                               |
| `src/styles/tokens.css`        | Design tokens: every color, space, radius and size comes from here |
| `src/styles/fonts.css`         | Self-hosted Plus Jakarta Sans (licence in `public/fonts/`)         |

Code imports its own sources through `#src/...` (a Node subpath import declared in `package.json`), never `../`.
