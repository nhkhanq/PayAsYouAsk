## Summary

<!-- What changed and why, in 2-4 sentences, for a reviewer who has not read the issue. -->

Closes #

## Preview

<!-- Show the result so a reviewer sees it without checking out the branch.
UI: a screenshot of each changed screen at phone width (before and after when something changed), or a short recording for a flow.
Service, core or Fiber: the command and its real output (trimmed), e.g. a test run, an RPC response, a log line.
Docs or tooling only: "No preview". Label anything simulated as simulated. -->

## Acceptance criteria

| Criterion | Command or check | Result |
|---|---|---|
|  |  |  |

## How it was tested

<!-- What ran, against what (unit tests, a local Fiber network, testnet). Say if a failure path was forced for real. -->

## Effect on funds and guarantees

<!-- Does this change who can move money, when, or what the product says about money? If not, write "None". -->

## Not verified

<!-- Anything that was not run for real, with the exact command a reviewer can run. "None" only if everything ran. -->

## Checklist

- [ ] The title is a Conventional Commits header (`type(scope): summary`)
- [ ] Every commit has one author, no `Co-authored-by` trailer and no emoji
- [ ] Tests cover the change; none were skipped, weakened or deleted
- [ ] Documentation updated where behaviour changed
- [ ] No secrets, keys, tokens or personal data in code, tests or fixtures
