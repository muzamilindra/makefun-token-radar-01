# makefun-token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/muzamilindra/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/muzamilindra/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: every protocol in the sealed DefiLlama snapshot that records no token,
ranked by an implied value, with a farm plan for each. Entry for make.fun's “Build the best token
launch radar” bounty.

## What it does

`main.ts` reads `/input/snapshot.json`, scores every launch candidate with `lib/model.ts`, and writes
`board.json` (the ranked board), `data.js` (the page's data), a copy of `dashboard/` and
`screenshots/`, and the judge's `dossier.json`.

The model is one formula applied to every row, with no protocol name special-cased:

```
implied = TVL × peer_multiple(category) × maturity(age, no token) × momentum(7-day TVL change)
```

- `peer_multiple` is the median market cap over TVL of the protocols in the same category that already
  trade, each ratio clamped to 0.01–10× so a legacy pool whose market cap is attributed elsewhere
  cannot set the category. That median is shrunk toward the snapshot-wide median by peer count,
  `(n × category + 3 × market) / (n + 3)`, so a thin category borrows the market's number instead of
  inheriting it whole; the page prints `n=` beside every multiple it uses.
- `maturity` rises from 0.50 at listing to 1.0 after four years with no token; a protocol with no
  listing date in the snapshot takes the snapshot's median age and is labelled *not recorded*.
- `momentum` is the seven-day TVL change clamped to −50%…+150%, weighted 0.50.

The board covers the house watchlist (a floor, never a ceiling) and every other launch candidate the
snapshot holds: exchanges, bridges and wrapped or staked products of a live token are set aside, and
the protocols that already trade are shown separately with the multiple the board borrows from them.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json   # a file, or a directory holding snapshot.json
```

Node 22.18+; standard library only. The page is static: open `out/dashboard/index.html` with
`out/data.js` beside it, no network.

## Layout

- `main.ts` — entrypoint: reads the snapshot, validates the board against the gate's rules, writes `/output`.
- `lib/model.ts` — snapshot parsing, the peer-multiple model, farm plans, the gate's board checks.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the board, filters, sort and the per-protocol detail rail.
- `screenshots/` — the board, a detail view and a filtered view of that page.
- `vendor/makefun-board.ts` — make.fun's vendored dossier library (copied from the kit's starter).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
