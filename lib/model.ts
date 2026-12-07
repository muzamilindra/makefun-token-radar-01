// The token radar's model: one sealed snapshot in, one ranked board out.
//
// What it does
//   The board ranks protocols that record no token yet by an implied value. The value is not a
//   prediction: it is what the protocol's own record would be worth if it traded at the multiple
//   its category peers already trade at, adjusted for how long it has run without a token and for
//   the seven-day direction of its TVL. No protocol name is special-cased: one function scores all.
//
//   peer_multiple(category) = median of mcap_usd / tvl_usd over the snapshot's protocols in that
//   category that already trade, each ratio clamped to 0.01..10 so one legacy pool whose market cap is
//   attributed elsewhere (Aave V2 carries AAVE's, at 19x) cannot set the category; the snapshot-wide
//   median stands in when a category has fewer than three trading protocols.
//   maturity(age)          = 0.55 + min(age_days, 1460) / 1460 * 0.45
//   momentum(change_7d)    = 1 + clamp(change_7d, -50, 150) / 100 * 0.40
//   implied                = round(tvl_usd * peer_multiple * maturity * momentum)
//
//   Age is counted from listed_at, the day DefiLlama began tracking the protocol: a protocol
//   tracked for years with no token has had longer to accumulate a launch story than one listed
//   last month. An unknown age is read as 365 days, the snapshot's typical listing age.
//
// Output
//   board       rows for /output/board.json: every pre-token protocol, ranked 1..N.
//   radar       the same rows plus the trading peers for the page's data.js.

/** One protocol as the sealed snapshot carries it: exactly ten fields. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated in the dashboard and used by every row alike. */
export interface ModelConstants {
  maturity_floor: number;
  maturity_span_days: number;
  momentum_weight: number;
  growth_floor: number;
  growth_cap: number;
  multiple_min: number;
  multiple_max: number;
  multiple_min_peers: number;
  unknown_age_days: number;
  min_board_rows: number;
  max_board_rows: number;
}

export const MODEL: ModelConstants = {
  maturity_floor: 0.55,
  maturity_span_days: 1460,
  momentum_weight: 0.4,
  growth_floor: -50,
  growth_cap: 150,
  multiple_min: 0.02,
  multiple_max: 8,
  multiple_min_peers: 3,
  unknown_age_days: 365,
  min_board_rows: 100,
  max_board_rows: 4000,
};

export const MODEL_VERSION = 'radar-2 peer-multiple';

/** A farm step: what to do, what it costs, how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. `model` is extra, for the page; the gate ignores unknown keys. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number;
  implied_value_usd: number;
  farm_steps: string[];
  farm_costs: string[];
  model: {
    peer_multiple: number;
    peers: number;
    maturity: number;
    momentum: number;
    watchlist: boolean;
  };
}

/** One trading peer, for the dashboard's "what already trades" view. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

/** The page's data.js payload. */
export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: ModelConstants;
  rows: BoardRow[];
  live: LiveRow[];
  categories: { name: string; pretoken: number; peers: number; multiple: number }[];
  stats: { pretoken: number; watchlist: number; board_rows: number; median_multiple: number; top_value: number };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Parse and check the snapshot; a malformed document is an error, never a guess. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || typeof data !== 'object') throw new Error('snapshot: not an object');
  if (typeof data.as_of !== 'string') throw new Error('snapshot: no as_of');
  if (!Array.isArray(data.protocols) || data.protocols.length === 0) throw new Error('snapshot: no protocols');
  if (!Array.isArray(data.watchlist)) throw new Error('snapshot: no watchlist');
  const seen = new Set<string>();
  const protocols: SnapshotProtocol[] = [];
  for (const p of data.protocols) {
    if (typeof p.slug !== 'string' || p.slug.length === 0) throw new Error('snapshot: protocol without a slug');
    if (seen.has(p.slug)) throw new Error(`snapshot: duplicate slug ${p.slug}`);
    seen.add(p.slug);
    if (!isFiniteNumber(p.tvl_usd)) throw new Error(`snapshot: ${p.slug} has no tvl_usd`);
    protocols.push({
      slug: p.slug,
      name: typeof p.name === 'string' && p.name.length > 0 ? p.name : p.slug,
      category: typeof p.category === 'string' && p.category.length > 0 ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: isFiniteNumber(p.change_7d) ? p.change_7d : null,
      mcap_usd: isFiniteNumber(p.mcap_usd) && p.mcap_usd > 0 ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    });
  }
  const watchlist = data.watchlist.filter((s): s is string => typeof s === 'string' && seen.has(s));
  return {
    as_of: data.as_of,
    source: typeof data.source === 'string' ? data.source : 'unknown',
    floor_usd: isFiniteNumber(data.floor_usd) ? data.floor_usd : 50_000_000,
    protocols,
    watchlist,
  };
}

/** A protocol records no token when none of market cap, CoinGecko id or symbol is recorded. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The categories the radar sets aside: a bridge, an exchange or a wrapped/staked product of a live token. */
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'CEX',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** Exchange names an entry cannot be farmed for a launch: their token, if any, is the exchange's. */
const EXCHANGES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

/** True when a protocol is a launch candidate the radar ranks; the watchlist's own exclusions, applied. */
export function isCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return false;
  const name = p.name.trim();
  const lower = name.toLowerCase();
  if (/\s(v|v[0-9]|[0-9]+\.[0-9]+)$/i.test(name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(name)) return false;
  return !EXCHANGES.some((ex) => lower.startsWith(ex));
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The middle value of a list; zero for an empty one. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Days from listed_at to the snapshot's as_of date; unknown ages read as the model's default. */
export function ageDays(p: SnapshotProtocol, asOf: string): number {
  if (p.listed_at === null) return MODEL.unknown_age_days;
  const listed = Date.parse(`${p.listed_at}T00:00:00Z`);
  const now = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(listed) || !Number.isFinite(now)) return MODEL.unknown_age_days;
  return Math.max(0, Math.round((now - listed) / 86_400_000));
}

/** The market's market-cap-to-TVL ratio for the protocols already trading, by category and overall. */
export function peerMultiples(snapshot: Snapshot): { byCategory: Map<string, { multiple: number; peers: number }>; overall: number } {
  const pools = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.01, 10);
    all.push(ratio);
    if (p.category === null) continue;
    const pool = pools.get(p.category) ?? [];
    pool.push(ratio);
    pools.set(p.category, pool);
  }
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [name, pool] of pools) {
    byCategory.set(name, {
      multiple: clamp(median(pool), MODEL.multiple_min, MODEL.multiple_max),
      peers: pool.length,
    });
  }
  return { byCategory, overall: clamp(all.length > 0 ? median(all) : 1, MODEL.multiple_min, MODEL.multiple_max) };
}

/** The implied value of one pre-token protocol, and the factors that made it. */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  peers: { byCategory: Map<string, { multiple: number; peers: number }>; overall: number },
  watchlist: Set<string>,
): BoardRow {
  const category = p.category;
  const found = category !== null ? peers.byCategory.get(category) : undefined;
  const peer = found !== undefined && found.peers >= MODEL.multiple_min_peers ? found : { multiple: peers.overall, peers: 0 };
  const age = ageDays(p, snapshot.as_of);
  const maturity = MODEL.maturity_floor + (Math.min(age, MODEL.maturity_span_days) / MODEL.maturity_span_days) * (1 - MODEL.maturity_floor);
  const growth = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const momentum = 1 + (growth / 100) * MODEL.momentum_weight;
  const implied = Math.max(1, Math.round(p.tvl_usd * peer.multiple * maturity * momentum));
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: age,
    implied_value_usd: implied,
    farm_steps: farmPlan(p, snapshot, age),
    farm_costs: farmCosts(p),
    model: { peer_multiple: round4(peer.multiple), peers: peer.peers, maturity: round4(maturity), momentum: round4(momentum), watchlist: watchlist.has(p.slug) },
  };
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function usd(value: number): string {
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(0)}M`;
  return `$${Math.round(value / 1000)}k`;
}

/** The cost and duration that go with each farm step, shown under it on the page. */
export function farmCosts(p: SnapshotProtocol): string[] {
  const size = p.tvl_usd >= 500_000_000 ? '5,000 to 20,000 USD' : p.tvl_usd >= 100_000_000 ? '2,000 to 5,000 USD' : '500 to 2,000 USD';
  return [
    'cost: none, 10 minutes',
    `cost: ${size} of capital, 5 to 15 USD gas, 15 minutes`,
    'cost: opportunity cost of the capital, 10 minutes a week',
    'cost: none, 5 minutes a week',
    'cost: none, 10 minutes a week',
    'cost: none, 5 minutes once',
  ];
}

/** Farm steps stay concrete: a starting position, the venue, a cost and a duration. */
export function farmPlan(p: SnapshotProtocol, snapshot: Snapshot, age: number): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const category = p.category ?? 'DeFi';
  const size = p.tvl_usd >= 500_000_000 ? '5,000 to 20,000' : p.tvl_usd >= 100_000_000 ? '2,000 to 5,000' : '500 to 2,000';
  const steps = [
    `Connect a fresh wallet to ${p.name} through its own app on ${chain}; keep it separate from wallets you have used for other airdrops so a snapshot can attribute the position to one address.`,
    `Fund it with ${size} USD of ${chain === 'Bitcoin' ? 'BTC or a wrapped BTC' : 'USDC or the chain\'s native asset'}, then deposit in the protocol's main ${category.toLowerCase()} pool; budget 5 to 15 USD of gas and 15 minutes for the first deposit.`,
    `Hold the position for at least 30 days and revisit it weekly: most snapshots average balances over time, so a position opened and closed in a day rarely counts. 10 minutes a week.`,
    `Record what you deposited and when in a plain spreadsheet with the transaction hashes; you will need them if the protocol opens a points or claim page and you have to prove the position. 5 minutes a week.`,
    `Watch ${p.name}'s docs and X account for a token, points or snapshot announcement; ${age >= 730 ? 'it has run for more than two years without a token, so a launch plan is more likely to be documented' : 'it is still early, so terms may change without notice'}. 10 minutes a week.`,
    `Set an exit rule before you deposit: leave if TVL halves in a month or the protocol pauses withdrawals; ${category} positions can be illiquid in a stress event, and the 7-day change recorded here is ${p.change_7d === null ? 'unreported' : `${p.change_7d.toFixed(1)}%`}. 5 minutes to write.`,
  ];
  return steps;
}

/** Build the ranked board and the page's payload from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarPayload } {
  const watchlist = new Set(snapshot.watchlist);
  const peers = peerMultiples(snapshot);
  const rows = snapshot.protocols
    .filter((p) => isCandidate(p) || watchlist.has(p.slug))
    .map((p) => scoreProtocol(p, snapshot, peers, watchlist))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug))
    .slice(0, MODEL.max_board_rows);
  if (rows.length < MODEL.min_board_rows) {
    throw new Error(`only ${rows.length} pre-token protocols: the gate wants at least ${MODEL.min_board_rows} rows`);
  }
  rows.forEach((row, index) => {
    row.rank = index + 1;
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      multiple: round4((p.mcap_usd as number) / p.tvl_usd),
      change_7d: p.change_7d,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd)
    .slice(0, 40);

  const categories = [...peers.byCategory.entries()]
    .map(([name, peer]) => ({
      name,
      pretoken: rows.filter((r) => r.category === name).length,
      peers: peer.peers,
      multiple: round4(peer.multiple),
    }))
    .sort((a, b) => b.pretoken - a.pretoken || a.name.localeCompare(b.name));

  const radar: RadarPayload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: MODEL,
    rows,
    live,
    categories,
    stats: {
      pretoken: rows.length,
      watchlist: snapshot.watchlist.length,
      board_rows: rows.length,
      median_multiple: round4(peers.overall),
      top_value: rows[0]?.implied_value_usd ?? 0,
    },
  };
  return { board: rows, radar };
}

/** The gate's board rules, checked here first: any issue, and the entry must not be written. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < MODEL.min_board_rows || board.length > MODEL.max_board_rows) {
    return `${board.length} rows, the gate wants ${MODEL.min_board_rows} to ${MODEL.max_board_rows}`;
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const slugs = new Set<string>();
  const ranks = new Set<number>();
  let previous = Number.POSITIVE_INFINITY;
  for (const row of board) {
    if (!known.has(row.slug)) return `invented slug ${row.slug}`;
    if (slugs.has(row.slug)) return `duplicate slug ${row.slug}`;
    slugs.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `${row.slug}: bad rank ${row.rank}`;
    if (ranks.has(row.rank)) return `duplicate rank ${row.rank}`;
    ranks.add(row.rank);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000) {
      return `${row.slug}: implied value ${row.implied_value_usd} outside the gate's range`;
    }
    if (row.implied_value_usd > previous) return `${row.slug}: implied value rises as rank ascends`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) return `${row.slug}: a farm step of ${trimmed.length} characters`;
    }
  }
  if (ranks.size !== board.length) return 'the ranks are not 1 to N';
  if (board.length > 1 && board.every((r) => r.implied_value_usd === board[0]!.implied_value_usd)) return 'every implied value is the same';
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) return `watchlist slug ${slug} missing from the board`;
  }
  return null;
}

/** data.js: the payload the page reads, assigned to window.RADAR. */
export function dataScript(payload: RadarPayload): string {
  return `// Generated by main.ts from the sealed snapshot; do not edit by hand.\nwindow.RADAR = ${JSON.stringify(payload)};\n`;
}

/** A short human line for the console: rows, coverage, top value. */
export function summaryLine(radar: RadarPayload): string {
  return `${radar.rows.length} pre-token rows, ${radar.stats.watchlist} watchlist slugs covered, top implied ${usd(radar.stats.top_value)}, median peer multiple ${radar.stats.median_multiple}x`;
}
