# deploy

Hosting for the testnet demo: the service's Fiber node and two demo reseller nodes, an nginx proxy that gives each node
a `wss` address browsers can dial, a same-origin `/ckb` proxy to a CKB node, and the service and apps on HTTPS with
`Document-Isolation-Policy`. Secrets come from the environment; nothing secret is committed.

Created on 4 December (ticket D-1).
