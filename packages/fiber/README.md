# @payasyouask/fiber

The Fiber adapter: a JSON-RPC client for `fnn` (service and reseller nodes) and a wrapper around the in-page node
(`@nervosnetwork/fiber-js`): start and restore, open a one-way channel, pay with a pinned route and an explicit fee
cap, list and close channels, and poll every operation to one of three outcomes (`reached`, `failed`, `timeout`).

May depend on `@payasyouask/core` only. Created on 4 December (tickets F-1 to F-4).
