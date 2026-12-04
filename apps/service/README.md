# apps/service

The PayAsYouAsk service: prices each use, answers requests with `402 Payment Required` (an invoice from the service's Fiber
node and an L402 token), serves the request once the preimage proves the payment, calls the model providers, settles
or cancels image payments on hold invoices, keeps prepaid credit where the browser cannot run a Fiber node, and
enforces free tries and daily budget caps.

Holds no user key. Provider keys never leave it. Its node's RPC is reached on localhost only.

Created on 4 December (tickets SV-1 to SV-9).
