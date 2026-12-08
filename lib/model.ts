// The token radar's model: one sealed snapshot in, one ranked board out.
//
// What it does
//   The board ranks protocols that record no token yet by an implied value. The value is not a
//   prediction: it is what the protocol's own record would be worth if it traded at the multiple its
//   category peers already trade at, adjusted for how long it has run without a token and for the
//   seven-day direction of its TVL. No protocol name is special-cased: one function scores all.
//
//   peer_ratio(category)   = median of mcap_usd / tvl_usd over the snapshot's protocols in that
//                            category that already trade, each ratio clamped to 0.01..10 so one legacy
//                            pool whose market cap is attributed elsewhere (Aave V2 carries AAVE's,
//                            at 19x) cannot set the category.
//   peer_multiple(c)       = (n * peer_ratio(c) + k * peer_ratio(all)) / (n + k), k = 3, clamped to
//                            0.02..8. A category with many trading peers keeps its own multiple; a
//                            thin one is pulled toward the snapshot's, instead of inheriting it whole.
//                            That shrinkage is what keeps rows in different categories from sharing
//                            one number, and the page prints n= beside every multiple.
//   maturity(age)          = 0.50 + min(age_days, 1460) / 1460 * 0.50
//   momentum(change_7d)    = 1 + clamp(change_7d, -50, 150) / 100 * 0.50
//   implied                = round(tvl_usd * peer_multiple * maturity * momentum)
//
//   Age is counted from listed_at, the day DefiLlama began tracking the protocol: a protocol
//   tracked for years with no token has had longer to accumulate a launch story than one listed
//   last month. A protocol whose listed_at is null takes the snapshot's median known age, is marked
//   age_known: false, and its farm plan says the listing date is not recorded instead of claiming one.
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
  ratio_clamp_min: number;
  ratio_clamp_max: number;
  multiple_min: number;
  multiple_max: number;
  peer_shrink_k: number;
  min_board_rows: number;
  max_board_rows: number;
}

export const MODEL: ModelConstants = {
  maturity_floor: 0.5,
  maturity_span_days: 1460,
  momentum_weight: 0.5,
  growth_floor: -50,
  growth_cap: 150,
  ratio_clamp_min: 0.01,
  ratio_clamp_max: 10,
  multiple_min: 0.02,
  multiple_max: 8,
  peer_shrink_k: 3,
  min_board_rows: 100,
  max_board_rows: 4000,
};

export const MODEL_VERSION = 'radar-3 shrunk peer multiple';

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
  model: {
    peer_multiple: number;
    peer_ratio: number;
    peers: number;
    maturity: number;
    momentum: number;
    age_known: boolean;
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

/** A category's multiple: the median its trading peers set, and the value after shrinkage. */
export interface CategoryPeer {
  multiple: number;
  ratio: number;
  peers: number;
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
  categories: { name: string; pretoken: number; peers: number; multiple: number; ratio: number }[];
  stats: {
    pretoken_records: number;
    watchlist: number;
    board_rows: number;
    median_multiple: number;
    median_age_days: number;
    top_value: number;
    rank_vs_tvl: number;
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** JSON's string order, by code unit: the same on every machine and locale, unlike localeCompare. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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

/**
 * A protocol records no token when DefiLlama lists no CoinGecko id and no symbol for it.
 * That is the house watchlist's own test (RULES "The snapshot"); mcap_usd is not part of it, and a
 * protocol that carries a market cap but no id or symbol still records no token.
 */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** The categories the radar sets aside, as the house list names them: a bridge, an exchange or a wrapped/staked product of a live token. */
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'CEX',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** Exchange names an entry cannot be farmed for a launch: their token, if any, is the exchange's. */
const EXCHANGES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];

/** The house rule that decides a candidate, field for field: the watchlist's own exclusions. */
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

/** Days from listed_at to the snapshot's as_of date; an unrecorded or unparseable date takes the fallback. */
export function ageDays(p: SnapshotProtocol, asOf: string, fallback: number): number {
  if (p.listed_at === null) return fallback;
  const listed = Date.parse(`${p.listed_at}T00:00:00Z`);
  const now = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(listed) || !Number.isFinite(now)) return fallback;
  return Math.max(0, Math.round((now - listed) / 86_400_000));
}

/**
 * The market's market-cap-to-TVL ratio for the protocols already trading, by category and overall,
 * shrunk by peer count. `medianAge` is the snapshot's median known listing age: the fallback for a
 * protocol whose listed_at is null.
 */
export function peerMultiples(snapshot: Snapshot): {
  byCategory: Map<string, CategoryPeer>;
  overall: number;
  medianAge: number;
} {
  const pools = new Map<string, number[]>();
  const all: number[] = [];
  const ages: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.listed_at !== null) ages.push(ageDays(p, snapshot.as_of, 0));
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, MODEL.ratio_clamp_min, MODEL.ratio_clamp_max);
    all.push(ratio);
    if (p.category === null) continue;
    const pool = pools.get(p.category) ?? [];
    pool.push(ratio);
    pools.set(p.category, pool);
  }
  const overall = clamp(all.length > 0 ? median(all) : 1, MODEL.multiple_min, MODEL.multiple_max);
  const byCategory = new Map<string, CategoryPeer>();
  for (const [name, pool] of pools) {
    const ratio = clamp(median(pool), MODEL.multiple_min, MODEL.multiple_max);
    const peers = pool.length;
    const k = MODEL.peer_shrink_k;
    const multiple = clamp((peers * ratio + k * overall) / (peers + k), MODEL.multiple_min, MODEL.multiple_max);
    byCategory.set(name, { multiple, ratio, peers });
  }
  const medianAge = ages.length > 0 ? Math.round(median(ages)) : 365;
  return { byCategory, overall, medianAge };
}

/** The implied value of one pre-token protocol, and the factors that made it. */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  peers: { byCategory: Map<string, CategoryPeer>; overall: number; medianAge: number },
  watchlist: Set<string>,
): BoardRow {
  const category = p.category;
  const found = category !== null ? peers.byCategory.get(category) : undefined;
  const peer: CategoryPeer = found ?? { multiple: peers.overall, ratio: peers.overall, peers: 0 };
  const ageKnown = p.listed_at !== null;
  const age = ageDays(p, snapshot.as_of, peers.medianAge);
  const maturity =
    MODEL.maturity_floor + (Math.min(age, MODEL.maturity_span_days) / MODEL.maturity_span_days) * (1 - MODEL.maturity_floor);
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
    farm_steps: farmPlan(p, age, ageKnown),
    model: {
      peer_multiple: round4(peer.multiple),
      peer_ratio: round4(peer.ratio),
      peers: peer.peers,
      maturity: round4(maturity),
      momentum: round4(momentum),
      age_known: ageKnown,
      watchlist: watchlist.has(p.slug),
    },
  };
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function usdShort(value: number): string {
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(value >= 100_000_000 ? 0 : 1)}M`;
  return `$${Math.round(value / 1000)}k`;
}

/** The verb that fits a category's own product: what a reader actually does with it. */
const CATEGORY_ACTION: Record<string, string> = {
  Lending: 'Supply',
  CDP: 'Open a collateralised debt position with',
  'Lending (CDP)': 'Open a collateralised debt position with',
  Dexes: 'Provide liquidity to',
  'DEX Aggregator': 'Route your own trades through',
  'Perp DEX': 'Post margin and trade on',
  Derivatives: 'Post margin and trade on',
  Yield: 'Deposit into',
  'Yield Aggregator': 'Deposit into a vault of',
  Farming: 'Stake liquidity tokens in',
  'Algo-Stables': 'Mint against collateral on',
  'Prediction Market': 'Provide liquidity to the markets of',
  'Risk Curator': 'Deposit into a vault curated by',
  Chain: 'Bridge value into and stake on',
  RWA: 'Deposit into the tokenised fund of',
  'RWA Lending': 'Supply against the tokenised collateral of',
  Insurance: 'Underwrite cover through',
  'Onchain Capital Allocator': 'Deposit into a vault of',
  Liquidations: 'Run liquidations through',
};

/** The product word that fits a category, so a step names a market or a vault and not a generic pool. */
const CATEGORY_VENUE: Record<string, string> = {
  Lending: 'lending market',
  CDP: 'vault',
  'Lending (CDP)': 'vault',
  Dexes: 'pools',
  'DEX Aggregator': 'router',
  'Perp DEX': 'order book',
  Derivatives: 'order book',
  Yield: 'vaults',
  'Yield Aggregator': 'vaults',
  Farming: 'farm',
  'Algo-Stables': 'stability pool',
  'Prediction Market': 'markets',
  'Risk Curator': 'curated vault',
  Chain: 'staking contract',
  RWA: 'fund',
  'RWA Lending': 'lending market',
  Insurance: 'cover pool',
  'Onchain Capital Allocator': 'vault',
  Liquidations: 'liquidation market',
};

/** The capital band a position needs for a protocol of this size, and what that costs to run. */
function positionBand(tvl: number): { capital: string; gas: string; minutes: number } {
  if (tvl >= 500_000_000) return { capital: '5,000 to 20,000 USD', gas: '10 to 30 USD', minutes: 20 };
  if (tvl >= 100_000_000) return { capital: '2,000 to 5,000 USD', gas: '5 to 15 USD', minutes: 15 };
  if (tvl >= 20_000_000) return { capital: '500 to 2,000 USD', gas: '3 to 10 USD', minutes: 15 };
  return { capital: '200 to 500 USD', gas: '1 to 5 USD', minutes: 10 };
}

/** Farm steps stay concrete: a verb that fits the product, the chain, the size, and what each step costs. */
export function farmPlan(p: SnapshotProtocol, age: number, ageKnown: boolean): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const extraChains = p.chains.length > 1 ? ` (it also runs on ${p.chains.slice(1, 3).join(', ')})` : '';
  const category = p.category ?? 'DeFi';
  const action = CATEGORY_ACTION[category] ?? 'Deposit into';
  const venue = CATEGORY_VENUE[category] ?? 'pools';
  const band = positionBand(p.tvl_usd);
  const asset = chain === 'Bitcoin' ? 'BTC' : chain === 'Solana' ? 'USDC or SOL' : 'USDC or the chain native asset';
  const growth =
    p.change_7d === null
      ? 'the snapshot reports no seven-day change for it, so read its TVL trend on DefiLlama yourself'
      : `its TVL is ${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% over seven days`;
  const ageLine = !ageKnown
    ? 'the snapshot records no listing date for it, so treat its timing as unknown'
    : age >= 730
      ? `it has been tracked for ${(age / 365).toFixed(1)} years with no token, long enough for a documented launch plan`
      : age >= 180
        ? `it has been tracked for ${Math.round(age / 30)} months with no token: a plan may exist but is not yet documented`
        : `it has been tracked for ${Math.round(age)} days with no token, so terms are early and may change`;

  return [
    `Open a fresh wallet on ${chain} for ${p.name} alone${extraChains} and label it by protocol: a snapshot can only credit the address it sees, so mixing positions across protocols weakens every attribution. Cost: none. Time: 10 minutes.`,
    `${action} ${p.name}'s ${venue} with ${band.capital} of ${asset}, using the app the protocol links from its own site: the snapshot records ${usdShort(p.tvl_usd)} of TVL and no third-party venue, so the protocol's own front end is the only market this plan can name. Cost: ${band.capital} of capital plus ${band.gas} of gas. Time: ${band.minutes} minutes for the first deposit.`,
    `Hold at least 30 days and revisit weekly, because ${growth}; averaging snapshots favour positions that survive more than one week. Cost: opportunity cost of the capital only. Time: 10 minutes a week.`,
    `Record every deposit with its transaction hash in one spreadsheet row: protocol, ${chain}, amount, date. Cost: none. Time: 5 minutes a week.`,
    `Watch ${p.name}'s docs, blog and social account for a token, points or snapshot announcement, and note whether a claim needs a position opened before a date; ${ageLine}. Cost: none. Time: 10 minutes a week.`,
    `Write an exit rule before the first deposit: leave if ${p.name}'s TVL halves, if withdrawals are paused, or if ${category} peers de-rate by half, since a ${category} position can be illiquid in a stress event. Cost: none. Time: 5 minutes once.`,
  ];
}

/** Build the ranked board and the page's payload from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarPayload } {
  const watchlist = new Set(snapshot.watchlist);
  const peers = peerMultiples(snapshot);
  const rows = snapshot.protocols
    .filter((p) => isCandidate(p) || watchlist.has(p.slug))
    .map((p) => scoreProtocol(p, snapshot, peers, watchlist))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || byCodeUnit(a.slug, b.slug))
    .slice(0, MODEL.max_board_rows);
  if (rows.length < MODEL.min_board_rows) {
    throw new Error(`only ${rows.length} pre-token protocols: the gate wants at least ${MODEL.min_board_rows} rows`);
  }
  rows.forEach((row, index) => {
    row.rank = index + 1;
  });

  // How far the board's order departs from a plain TVL ranking: the model's own claim, measured.
  const byTvl = [...rows].sort((a, b) => b.tvl_usd - a.tvl_usd || byCodeUnit(a.slug, b.slug));
  const tvlRank = new Map(byTvl.map((row, index) => [row.slug, index + 1] as const));
  const rankVsTvl = rows.filter((row) => Math.abs((tvlRank.get(row.slug) ?? row.rank) - row.rank) > 10).length;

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
    .sort((a, b) => b.mcap_usd - a.mcap_usd || byCodeUnit(a.slug, b.slug))
    .slice(0, 40);

  const categories = [...peers.byCategory.entries()]
    .map(([name, peer]) => ({
      name,
      pretoken: rows.filter((r) => r.category === name).length,
      peers: peer.peers,
      multiple: round4(peer.multiple),
      ratio: round4(peer.ratio),
    }))
    .sort((a, b) => b.pretoken - a.pretoken || byCodeUnit(b.name, a.name));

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
      pretoken_records: snapshot.protocols.filter(isPreToken).length,
      watchlist: snapshot.watchlist.length,
      board_rows: rows.length,
      median_multiple: round4(peers.overall),
      median_age_days: peers.medianAge,
      top_value: rows[0]?.implied_value_usd ?? 0,
      rank_vs_tvl: rankVsTvl,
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

/** A short human line for the console: rows, coverage, top value, and how far the order moves off TVL. */
export function summaryLine(radar: RadarPayload): string {
  return (
    `${radar.rows.length} pre-token rows from ${radar.stats.pretoken_records} that record no token, ` +
    `${radar.stats.watchlist} watchlist slugs covered, top implied ${usdShort(radar.stats.top_value)}, ` +
    `median peer multiple ${radar.stats.median_multiple}x, ${radar.stats.rank_vs_tvl} of ${radar.rows.length} ranks differ from a TVL-only order`
  );
}
