# NSE Option Chain

Real-time NSE F&O option chain dashboard for ~200 stocks, powered by [Zerodha Kite](https://kite.trade/). The server selects strikes via asymmetric sigma bounds, streams live bids over Kite's ticker websocket, computes delta/returns/margins using **NSE trading-minute** math, pushes alerts, and serves a React SPA for chain monitoring, order placement, and ban management.

**All broker I/O runs server-side** — the browser never talks to Kite directly.

## Features

- **Live option chain** — bid, sell value, return %, delta, sigma metrics, margin status, underlying gain/loss
- **Asymmetric sigma strike selection** — CE ceiling / PE floor with configurable SD multiplier
- **Intraday-aware time math** — sigma and delta use NSE equity-derivatives market minutes (9:15–15:40 IST), not calendar days
- **Sortable table** — sort by return value, strike position, delta; search by strike
- **Real-time notifications** — order-trigger alerts (when return % crosses `orderPercent`) and top-bid changes; toast + sound + history sheet
- **Option sell orders** — NFO MIS SELL LIMIT from the chain table with depth view and margin check
- **AMO buy orders** — laddered CNC equity buys on `/amo` (regular or AMO per row)
- **Pledgeable G-Secs** — Zerodha-approved government bonds on NSE and matched BSE listings, seller-based YTM rankings, target-YTM buy ceilings and Bond Cards with risk, carry, scenarios and seller depth on `/gsecs`
- **Ban management** — auto-fetched NSE F&O ban list + persistent custom bans; banned symbols excluded from chain load
- **Dark mode** — light / dark / system theme toggle
- **Batch margin lookups** — Kite `orderMargins` with rate limiting
- **SQLite instrument catalog** — Kite instruments + NSE volatility, holiday-aware market-minute math
- **Typed Hono RPC + WebSocket** — real-time chain, status, and notification stream

## Demo

Load the chain with SD multiplier 2, switch theme, and open the sell order modal from the return column.

<div align="center">

[![Watch the demo — apply filter with SD 2, toggle theme, open sell order modal](docs/demo/demo-poster.png)](https://github.com/anurag-roy/all-option-chain/blob/main/docs/demo/demo.mp4)

▶ **[Watch demo video](https://github.com/anurag-roy/all-option-chain/blob/main/docs/demo/demo.mp4)** · [Download MP4](docs/demo/demo.mp4)

</div>

## Tech stack

| Layer | Stack |
|-------|-------|
| Server | TypeScript, Hono, `@hono/node-server`, `@hono/node-ws` |
| Client | React 19, Vite 8, TanStack Router, TanStack Table & Query, Tailwind v4 |
| RPC | `hono/client` typed RPC |
| Database | Drizzle ORM + SQLite (`@libsql/client`) |
| Broker | `kiteconnect-ts` (REST + `KiteTicker` websocket) |

## Prerequisites

- Node.js 20+
- A [Zerodha Kite](https://kite.trade/) account with API access (API key + secret)
- For automated login: TOTP secret configured in `.env`

## Quick start

```bash
# Clone and install
git clone https://github.com/anurag-roy/all-option-chain.git
cd all-option-chain
npm install

# Configure environment
cp .env.example .env
# Edit .env with your Kite credentials

# Initialize database
npm run db:push
npm run db:seed

# Authenticate with Kite (writes .data/accessToken.txt)
npm run login
# Or, with TOTP configured:
npm run auto-login

# Development — run in two terminals
npm run dev          # API + WebSocket on :4000 (or PORT from .env)
npm run dev:client   # Vite dev server on :5173 (proxies /api → server)
```

Open [http://localhost:5173](http://localhost:5173), pick an expiry, and load the chain.

> **Note:** `client/vite.config.ts` proxies `/api` to port `3000` by default. Set `PORT=3000` in `.env`, or update the proxy target to match your server port (default `4000`).

### Production

```bash
npm run build   # builds client → client/dist
npm start       # Hono serves the SPA + API on PORT
```

## Pages

| Route | Purpose |
|-------|---------|
| `/` | Option chain — filter form + live sortable table |
| `/amo` | AMO laddered equity buy orders |
| `/gsecs` | Pledgeable G-Secs sorted by ascending RRR Rank, with target-YTM buy ceilings, risk metrics and Bond Cards |
| `/settings` | NSE + custom stock ban management |

## Environment variables

Copy `.env.example` to `.env` and fill in:

| Variable | Description |
|----------|-------------|
| `PORT` | HTTP server port (default `4000`) |
| `DATABASE_URL` | SQLite path (default `file:.data/database.db`) |
| `KITE_API_KEY` | Kite Connect API key |
| `KITE_API_SECRET` | Kite Connect API secret |
| `KITE_USER_ID` | Zerodha user ID (for login scripts) |
| `KITE_PASSWORD` | Zerodha password (for login scripts) |
| `KITE_TOTP_SECRET` | TOTP secret (for `auto-login`) |

The Kite access token is written to `.data/accessToken.txt` by the login scripts and read at server startup. If missing, the server starts but live market data will not work.

**Do not commit** `.env`, `.data/accessToken.txt`, or `.data/database.db`.

## Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start API + WebSocket server with hot reload |
| `npm run dev:client` | Start Vite dev server |
| `npm run build` | Install deps + build client for production |
| `npm start` | Run production server |
| `npm run login` | Interactive Kite login |
| `npm run auto-login` | TOTP-based Kite login |
| `npm run db:push` | Push Drizzle schema to SQLite |
| `npm run db:migrate` | Run Drizzle migrations |
| `npm run db:generate` | Generate Drizzle migration |
| `npm run db:seed` | Seed instruments, volatility, and holidays |
| `npm run data:prepare` | `db:migrate` + `db:seed` |
| `npm run db:studio` | Open Drizzle Studio |
| `npm run typecheck` | Typecheck server |
| `npm run format` | Prettier on server + client |

## Architecture

```
React SPA ──HTTP (Hono RPC)──► Hono API (/api/*)
React SPA ◄──WebSocket────────► /api/ws
                                    │
                                    ▼
                          ClientBroadcaster
                                    │
                                    ▼
                        OptionChainCoordinator
                         ├── InstrumentCatalog (DB)
                         ├── SubscriptionPlanner (sigma strikes)
                         ├── MarketMinutesCache (T/N for sigma + delta)
                         ├── BansService (NSE + custom bans)
                         ├── Kite REST (quotes, margins, orders)
                         ├── MarketDataService (KiteTicker)
                         ├── MarginBook (cached margins)
                         └── calculators/ (delta, sigma, returns)
```

### Market minutes

Sigma bounds and Black-Scholes delta use **NSE trading minutes**, not working days:

- **Current session:** 9:15 AM – 3:40 PM IST (385 minutes per full trading day), effective 3 August 2026
- **Historical sessions:** dates before 3 August 2026 retain the prior 9:15 AM – 3:30 PM session (375 minutes)
- **Skipped:** weekends and NSE holidays (from `holidays` table, seeded via `.data/nse_holidays.csv`)
- **`T`** — market minutes in the last year (cached at startup)
- **`N`** — market minutes from now until expiry (60s cache TTL; decays during the session)
- **Delta** uses year fraction `N / T`; sigma formulas use `sqrt(T / N)` as before

The table hides option rows with a strike position below **2.5%** throughout the day. Eligible contracts still update
in the background when hidden by this cutoff.

From **15:35:01 through 15:40:00 IST each day**, the option chain freezes each stock's underlying LTP at its latest
available value before the cutoff. Both CE and PE strikes within **97.5%–102.5%** of that frozen value (including
the boundaries) are excluded, even if they pass the other filters. Option bids and OI continue updating. The freeze
survives filter changes and ends after 15:40:00; each day gets a new snapshot. A stock first loaded during the window
uses its first available underlying quote, since the app has no historical cutoff price for it.

[NSE CAS timings](https://www.nseindia.com/static/products-services/closing-auction-session) confirm that CAS ends
at 15:35 and equity derivatives trade until 15:40. The 2.5% exclusion is this app's additional filter.

### API endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/user` | Kite profile |
| GET | `/api/user/margin` | Account net margin |
| GET | `/api/chain/status` | Engine status + row counts |
| GET | `/api/chain/expiries` | Upcoming option expiry dates |
| GET | `/api/chain/symbols` | All equity names in DB |
| GET | `/api/chain/equities` | Equity tradingsymbols (AMO combobox) |
| POST | `/api/chain/filter` | Apply filter and load chain |
| GET | `/api/bans` | NSE + custom banned stocks |
| POST | `/api/bans/toggle` | Toggle custom ban `{ name }` |
| GET | `/api/orders/quote` | Bid/ask depth for an instrument |
| GET | `/api/gsecs` | Seeded pledgeable G-Secs, seller-only prices and both rankings; `refresh=true` refreshes quotes |
| GET | `/api/gsecs/target-prices` | Theoretical dirty prices and tick-floored buy ceilings for `targetYtm` (0–100), keyed by `EXCHANGE:tradingsymbol` |
| GET | `/api/gsecs/depth` | Top-five seller levels for an approved G-Sec (`tradingsymbol` and `exchange=NSE|BSE`, default NSE) |
| POST | `/api/orders/margin` | Margin for a single sell order |
| POST | `/api/orders/sell` | Place NFO MIS SELL LIMIT order |
| POST | `/api/orders/amo` | Batch CNC BUY orders (regular or AMO) |
| WS | `/api/ws` | Live chain + G-Secs + status + notifications |

### G-Sec scanner

`npm run db:seed` fetches the [Zerodha Approved Securities list](https://zerodha.com/approved-securities/) through its [public feed](https://public.zrd.sh/crux/approved-securities.json). Only the Government Securities category is stored. Unapproved securities and securities with a breached broker pledge limit are excluded. Tokens are mapped using the NSE instrument list already downloaded by the seed. Exact maturities come from [NSE's debt master](https://nsearchives.nseindia.com/content/equities/DEBT.csv), supplemented by the source-cited legacy reference in `server/scripts/data/legacy-gsecs.ts`, matched by ISIN. [BSE's daily master](https://www.bseindia.com/downloads/Help/file/SCRIP.zip) matches active BSE counterparts by ISIN and scrip code to the existing Kite BSE download. BSE listings reuse NSE bond terms, with their own symbol, token and tick. Missing BSE counterparts are fine; an available counterpart with unsupported clean-price quotation aborts the seed. NSE's separate trading and clearing calendars determine the shared T+1 settlement. Both venues' bonds, terms, tokens and settlement dates are saved in SQLite atomically with the equity/option instruments. Source failures, conflicting metadata and unavailable calendars abort before writes.

Run `npm run data:prepare` each morning, then start the app. It applies migrations and seeds the daily list. Runtime reads the seeded list from SQLite and caches it for the whole IST day, including across ticker reconnects; it does not fetch the approved feed or NSE instrument list. An unseeded or older-day snapshot shows an instruction to run `npm run data:prepare`. Reseeding during the same day requires an app restart to replace the in-memory catalog.

- NSE and BSE listings appear as separate rows, with independent seller books and YTM values in one combined ranking. A dot beside the G-Sec name identifies BSE, black in light mode and white in dark mode. Search accepts exchange and ISIN as well as symbol, coupon and maturity.
- **Coupon** comes from the approved NSE bond, reused for BSE counterparts by ISIN. Shortened NSE coupons are normalized: `68GS2060-GS` uses `680`, `75GS2034-GS` uses `750`; `1018GS` uses `1018`. Approved `GR` issues and letter suffixes are supported as well.
- **Sell Rate** is the lowest positive seller price with positive available quantity. Buyer prices and last traded prices are never used.
- **RRR (YTM)** is quoted annual yield to maturity: the solver discounts semiannual coupons and ₹100 redemption to match the best seller's price, using T+1 settlement and 30E/360 fractional coupon periods. NSE quotes already include accrued interest; it is not added again. Coupon `750` means ₹7.50 annually per ₹100 face value, or ₹3.75 each half year. RRR Rank uses the full-precision yield, highest first; display retains four decimal places. The table places RRR Rank beside G-Sec and defaults to ascending rank order. Click the RRR Rank header to toggle ascending/descending; unranked bonds stay last in either direction. Equal yields share a rank (1, 1, 3). [Calculation and sources](docs/gsec-ytm.md).
- **Target YTM** defaults to 8% and applies to all displayed bonds. **Buy Rate** discounts the remaining payments at that target and floors the dirty-price ceiling to each listing's tick (₹0.01 on NSE; currently ₹0.01 or ₹0.05 on BSE). Seller prices at or below the ceiling are highlighted green; other rows remain visible. Ceilings are calculated server-side from SQLite when the target, settlement date or seed changes. Live quote comparisons use the existing ticker, without extra broker requests.
- **Tier 1 analytics** use each listing's seller-based YTM and the same coupon schedule: Macaulay/modified duration, symmetric ±1 bp DV01 and convexity, exact ±10/25/50/100 bp prices, and 1M/3M/6M/1Y carry at unchanged YTM. Returns are gross holding-period returns with coupons held as cash. Horizons use calendar dates from settlement and stop at maturity, counting redemption once.
- **Tier 2 curve analytics** use CCIL NSS parameters fetched only during `db:seed` / `data:prepare`, with dated versions retained in SQLite. The app uses explicitly approved ACT/365 continuous discounting, solves fair YTM from fair dirty price, and displays market-minus-fair spread and configurable CHEAP/FAIR/RICH tags. Each venue uses its own sellers against the shared benchmark.
- **Bond Card** replaces Market Depth and shows pricing, theoretical and executable target prices, risk, unchanged-YTM carry, spread-preserved carry + roll, exact scenarios, local CCIL zero-curve and price-shock charts, and top-five seller levels. The curve reference date and conventions appear in the card. Green continues to mean Sell <= target Buy Rate; RV tags have separate colors.
- Curve imports can fail without losing standalone analytics. A stored curve is usable for up to `GSEC_CURVE_MAX_AGE_DAYS` (default 7 calendar days); older curves disable curve-dependent metrics. Unknown publication times stay null, with first observation used to prevent lookahead. `GSEC_RV_THRESHOLD_BP` defaults to 5; `GSEC_CURVE_DAY_COUNT` and `GSEC_CURVE_COMPOUNDING` are explicit convention settings. Restart after reseeding; convention changes require reseeding. `data:prepare` applies the new curve-table migration automatically. Tier 3 forecast features remain deferred.
- Missing quotes and empty seller books remain visible with no RRR or rank. Bonds matured by settlement, or without a solvable yield, have no RRR rank.
- G-Secs share the existing server-side Kite ticker in `full` mode. Seller prices, rankings and top-five seller depth update from the same ticks, with client snapshots batched every 250 ms. There is no periodic price or depth polling.
- REST quotes load initial prices and recover prices after a ticker reconnect through the existing rate-limited queue. The seeded catalog is reused for the day; a minute timer detects a new IST day and checks its DB seed without contacting the approved feed or downloading instruments.
- The ticker combines option-chain and G-Sec subscriptions by owner, counts unique tokens against the 3,000-instrument limit and restores modes after reconnecting. Leaving `/gsecs` stops G-Sec messages to that browser; the server keeps the scanner warm until shutdown. Disconnections retain the last prices with a disconnected status; failed data refreshes clear the ranking.

### Chain filter

```typescript
{
  expiry: string;        // ISO date, e.g. "2026-06-26"
  sdMultiplier: number;  // default 1
  entryValue: number;    // default 99 — client-side display filter only
  orderPercent: number;  // default 0.5 — server-side order-trigger alert threshold
  symbols?: string[];    // optional subset
}
```

### WebSocket

**Client → server:** `subscribe`, `unsubscribe`, `updateFilter`, `updateSdMultiplier`

**Server → client:** `optionChain`, `status`, `sdMultiplierUpdated`, `notification`

Notifications fire when a row's return % crosses `orderPercent` (with margin ready) or when the top-return row's bid changes. Important alerts play a sound and show a toast.

## Project structure

```
├── .env / .env.example
├── .data/
│   ├── accessToken.txt     # Kite token (gitignored)
│   ├── database.db         # SQLite (gitignored)
│   └── nse_holidays.csv
├── server/
│   ├── index.ts            # Bootstrap
│   ├── app.ts              # Hono routes + WebSocket
│   ├── db/                 # Drizzle schema
│   ├── routes/             # user, chain, orders, bans
│   ├── lib/
│   │   ├── calculators/    # delta, sigma, returns
│   │   ├── market-minutes.ts       # NSE session minute math
│   │   └── services/       # coordinator, kite, market-data, market-minutes-cache, bans, etc.
│   ├── shared/             # Zod schemas, types, config, amo helper
│   └── scripts/            # seed, login, build
└── client/
    └── src/
        ├── routes/         # /, /amo, /settings
        └── components/     # chain table, orders, bans, notifications
```

## Tips & gotchas

1. **Entry value filter is client-side.** The server sends all rows; the table filters where `sellValue >= entryValue`. Default `99` hides most rows when markets are closed (bids at 0). Lower to `0` to see data off-hours.

2. **OI filter is server-side.** Contracts with zero open interest are dropped before subscription.

3. **Banned symbols are auto-excluded.** NSE daily bans are fetched once per IST day; custom bans persist until removed. Both are applied server-side in `applyFilter`.

4. **`orderPercent` drives alerts.** It is not just a display setting — the server uses it for order-trigger notifications.

5. **Expiry format.** The database stores ISO dates (`YYYY-MM-DD`). Do not mix with legacy `MAR-2026` style strings.

6. **Avoid duplicate filter calls.** The filter form uses HTTP POST; the WebSocket also supports `updateFilter`. Don't trigger both for the same action.

7. **Rate limits.** Quote, margin, and order requests are queued (`p-queue`). Don't remove these queues.

8. **Vite proxy port.** Ensure the dev proxy target matches your server `PORT` (see Quick start note).

9. **Sigma/delta shift intraday.** `minutesTillExpiry` decreases during market hours (refreshed every 60s), so bounds and delta update through the session.

## Development

```bash
npm run typecheck              # server TypeScript
cd client && npm run typecheck # client TypeScript
cd client && npm run build     # client production build
npm run format                 # Prettier
```

For deeper architecture notes, service internals, and contributor guidelines, see [AGENTS.md](./AGENTS.md).

## License

MIT © [Anurag Roy](https://anuragroy.dev)
