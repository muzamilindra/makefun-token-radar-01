// Token Radar — the page's behaviour: filter, sort, and a detail rail for one protocol.
// No framework and no network: everything comes from window.RADAR, written beside this page.
(function () {
  'use strict';

  var R = window.RADAR;
  if (!R || !Array.isArray(R.rows)) {
    document.body.innerHTML = '<p style="padding:40px">data.js did not load: run main.ts to write it beside dashboard/.</p>';
    return;
  }

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    category: params.get('category') || '',
    chain: params.get('chain') || '',
    watch: params.get('watch') === '1',
    sort: params.get('sort') || 'value',
    dirDefault: null,
    dir: params.get('dir') === 'asc' ? 1 : -1,
    slug: params.get('slug') || (R.rows[0] ? R.rows[0].slug : ''),
  };

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function usd(v) {
    if (v >= 1e12) return '$' + (v / 1e12).toFixed(1) + 'T';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(1) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + 'M';
    return '$' + Math.round(v / 1000) + 'k';
  }

  function pct(v) {
    if (v === null || v === undefined) return '<span class="flat">—</span>';
    var cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }

  function age(days) {
    if (days >= 730) return (days / 365).toFixed(1) + ' yr';
    if (days >= 60) return Math.round(days / 30) + ' mo';
    return Math.round(days) + ' d';
  }

  // ---- header numbers ----
  $('meta').innerHTML =
    '<dt>snapshot</dt><dd>' + esc(R.as_of) + '</dd>' +
    '<dt>watchlist floor</dt><dd>' + usd(R.floor_usd) + '</dd>' +
    '<dt>model</dt><dd>' + esc(R.model_version) + '</dd>';

  var medianPeer = R.stats.median_multiple;
  $('strip').innerHTML =
    '<div class="stat"><b>' + R.stats.board_rows + '</b><span>ranked, of ' + R.stats.pretoken_records + ' protocols that record no token</span></div>' +
    '<div class="stat"><b>' + R.stats.watchlist + '</b><span>on the watchlist, all covered</span></div>' +
    '<div class="stat"><b>' + usd(R.stats.top_value) + '</b><span>highest implied value</span></div>' +
    '<div class="stat"><b>' + medianPeer.toFixed(2) + '×</b><span>market-wide market cap / TVL</span></div>';

  // ---- filters ----
  var categories = {};
  var chains = {};
  R.rows.forEach(function (r) {
    categories[r.category || 'Uncategorised'] = (categories[r.category || 'Uncategorised'] || 0) + 1;
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });

  var categorySelect = $('category');
  categorySelect.innerHTML = '<option value="">All categories</option>' +
    Object.keys(categories).sort(function (a, b) { return categories[b] - categories[a]; })
      .map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + categories[c] + ')</option>'; }).join('');
  var chainSelect = $('chain');
  chainSelect.innerHTML = '<option value="">All chains</option>' +
    Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; })
      .map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>'; }).join('');

  $('q').value = state.q;
  categorySelect.value = state.category;
  chainSelect.value = state.chain;
  $('watch').checked = state.watch;

  function visible() {
    var q = state.q.trim().toLowerCase();
    var list = R.rows.filter(function (r) {
      if (state.watch && !r.model.watchlist) return false;
      if (state.category && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    list.sort(function (a, b) {
      var d;
      if (key === 'rank') d = a.rank - b.rank;
      else if (key === 'name') d = a.name.localeCompare(b.name);
      else if (key === 'tvl') d = a.tvl_usd - b.tvl_usd;
      else if (key === 'growth') d = (a.change_7d || 0) - (b.change_7d || 0);
      else if (key === 'multiple') d = a.model.peer_multiple - b.model.peer_multiple;
      else d = a.implied_value_usd - b.implied_value_usd;
      return dir * d;
    });
    return list;
  }

  // ---- value map: TVL against implied value, both log, one dot per row ----
  function renderMap() {
    var svg = document.getElementById('map');
    if (!svg) return;
    // The namespace comes from the page's own <svg>, so no URL literal lives in this file.
    var NS = svg.namespaceURI;
    if (!NS) return;
    // Padding names are their own: a local `var R` here would shadow the payload (window.RADAR).
    var W = 900, H = 170, padL = 48, padR = 10, padT = 8, padB = 22;
    var xs = R.rows.map(function (r) { return Math.log10(Math.max(1, r.tvl_usd)); });
    var ys = R.rows.map(function (r) { return Math.log10(Math.max(1, r.implied_value_usd)); });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var padX = (x1 - x0) * 0.04, padY = (y1 - y0) * 0.08;
    x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    var px = function (v) { return padL + ((v - x0) / (x1 - x0)) * (W - padL - padR); };
    var py = function (v) { return H - padB - ((v - y0) / (y1 - y0)) * (H - padT - padB); };
    var el = function (name, attrs) {
      var node = document.createElementNS(NS, name);
      for (var k in attrs) node.setAttribute(k, attrs[k]);
      return node;
    };
    var frag = document.createDocumentFragment();
    for (var e = Math.ceil(x0); e <= Math.floor(x1); e++) {
      frag.appendChild(el('line', { class: 'grid', x1: px(e), x2: px(e), y1: padT, y2: H - padB }));
      var tx = el('text', { class: 'tick', x: px(e) + 3, y: H - 8 }); tx.textContent = usd(Math.pow(10, e)); frag.appendChild(tx);
    }
    for (var f = Math.ceil(y0); f <= Math.floor(y1); f++) {
      frag.appendChild(el('line', { class: 'grid', x1: padL, x2: W - padR, y1: py(f), y2: py(f) }));
      var ty = el('text', { class: 'tick', x: 4, y: py(f) + 3 }); ty.textContent = usd(Math.pow(10, f)); frag.appendChild(ty);
    }
    R.rows.forEach(function (r) {
      var cls = 'dot' + (r.rank <= 10 ? ' top' : r.model.watchlist ? ' watch' : '');
      frag.appendChild(el('circle', { class: cls, cx: px(Math.log10(Math.max(1, r.tvl_usd))), cy: py(Math.log10(Math.max(1, r.implied_value_usd))), r: r.rank <= 10 ? 3 : 2.2 }));
    });
    svg.textContent = '';
    svg.appendChild(frag);
  }

  // ---- table ----
  function renderTable() {
    var list = visible();
    $('count').textContent = list.length + ' of ' + R.rows.length + ' rows';
    $('empty').hidden = list.length > 0;
    var html = list.map(function (r) {
      var selected = r.slug === state.slug ? ' class="selected"' : '';
      var chip = r.model.watchlist ? '<span class="chip watch">watchlist</span>' : '';
      return '<tr' + selected + ' data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + ' ' + chip + '</span></td>' +
        '<td><span class="chip">' + esc(r.category || '—') + '</span></td>' +
        '<td>' + esc(r.chains[0] || '—') + (r.chains.length > 1 ? ' <span class="chip">+' + (r.chains.length - 1) + '</span>' : '') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + r.model.peer_multiple.toFixed(2) + '×</td>' +
        '<td class="num value">' + usd(r.implied_value_usd) + '</td>' +
        '</tr>';
    }).join('');
    $('rows').innerHTML = html;
    // A filter that hides the selected protocol moves the rail to the first row still on screen.
    if (list.length > 0 && !list.some(function (r) { return r.slug === state.slug; })) {
      state.slug = list[0].slug;
      renderDetail();
      var first = document.querySelector('tr[data-slug="' + state.slug.replace(/"/g, '') + '"]');
      if (first) first.className = 'selected';
    }
  }

  $('rows').addEventListener('click', function (event) {
    var tr = event.target.closest('tr[data-slug]');
    if (!tr) return;
    select(tr.getAttribute('data-slug'));
  });

  function find(slug) {
    for (var i = 0; i < R.rows.length; i++) if (R.rows[i].slug === slug) return R.rows[i];
    return null;
  }

  function select(slug) {
    state.slug = slug;
    renderTable();
    renderDetail();
    var url = new URLSearchParams({
      q: state.q, category: state.category, chain: state.chain,
      watch: state.watch ? '1' : '0', sort: state.sort, dir: state.dir === 1 ? 'asc' : 'desc', slug: slug,
    });
    try { history.replaceState(null, '', '?' + url.toString()); } catch (e) { /* file:// in some browsers */ }
  }

  // ---- detail rail ----
  function renderDetail() {
    var r = find(state.slug) || R.rows[0];
    if (!r) { $('detail').innerHTML = '<p class="hint">No protocol selected.</p>'; return; }
    var peerLine = r.model.peers > 0
      ? 'median of ' + r.model.peers + ' trading ' + (r.category || 'protocol') + ' peers at ' + r.model.peer_ratio.toFixed(2) + '×, shrunk toward the snapshot median'
      : 'no trading peers in this category, so the snapshot-wide ratio stands in';
    var steps = r.farm_steps.map(function (step) {
      return '<li>' + esc(step).replace(/\b(Cost|Time):/g, '<b>$1:</b>') + '</li>';
    }).join('');
    $('detail').innerHTML =
      '<p class="eyebrow">rank ' + r.rank + ' of ' + R.rows.length + (r.model.watchlist ? ' · watchlist' : '') + '</p>' +
      '<h3>' + esc(r.name) + '</h3>' +
      '<p class="sub">' + esc(r.slug) + ' · ' + esc(r.category || 'no category') + '</p>' +
      '<div class="chains">' + r.chains.slice(0, 5).map(function (ch) { return '<span>' + esc(ch) + '</span>'; }).join('') +
      (r.chains.length > 5 ? '<span>+' + (r.chains.length - 5) + ' more</span>' : '') + '</div>' +
      '<dl class="facts">' +
      '<div><dt>Implied value</dt><dd class="value">' + usd(r.implied_value_usd) + '</dd></div>' +
      '<div><dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd></div>' +
      '<div><dt>7-day TVL</dt><dd>' + pct(r.change_7d) + '</dd></div>' +
      '<div><dt>No token for</dt><dd>' + (r.model.age_known ? age(r.age_days) : 'not recorded') + '</dd></div>' +
      '</dl>' +
      '<div class="breakdown">' +
      'TVL <b>' + usd(r.tvl_usd) + '</b><br>' +
      '× peer multiple <b>' + r.model.peer_multiple.toFixed(2) + '×</b> (' + esc(peerLine) + ')<br>' +
      '× maturity <b>' + r.model.maturity.toFixed(2) + '</b> (' + (r.model.age_known ? 'age ' + Math.round(r.age_days) + ' days' : 'listing date not recorded') + ')<br>' +
      '× momentum <b>' + r.model.momentum.toFixed(2) + '</b> (7-day ' + (r.change_7d === null ? 'unreported' : r.change_7d.toFixed(1) + '%') + ')<br>' +
      '= <b>' + usd(r.implied_value_usd) + '</b> implied'
      + '</div>' +
      '<h2 style="margin-top:4px">Farm plan</h2>' +
      '<ol class="plan">' + steps + '</ol>' +
      '<p class="hint">Records no token: DefiLlama lists no symbol and no market cap for it. That is a record, not proof, and no plan below promises a launch or a reward.</p>';
  }

  // ---- controls ----
  if (!params.get('dir')) state.dir = state.sort === 'rank' || state.sort === 'name' ? 1 : -1;

  var timer = null;
  $('q').addEventListener('input', function (e) {
    clearTimeout(timer);
    var value = e.target.value;
    timer = setTimeout(function () { state.q = value; state.slug = state.slug; renderTable(); }, 90);
  });
  categorySelect.addEventListener('change', function (e) { state.category = e.target.value; renderTable(); });
  chainSelect.addEventListener('change', function (e) { state.chain = e.target.value; renderTable(); });
  $('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderTable(); });
  var heads = document.querySelectorAll('th.sortable');
  function paintSort() {
    heads.forEach(function (th) {
      var mark = th.querySelector('.arrow');
      if (!mark) { mark = document.createElement('span'); mark.className = 'arrow'; th.appendChild(mark); }
      mark.textContent = th.getAttribute('data-key') === state.sort ? (state.dir === 1 ? ' ▲' : ' ▼') : '';
    });
  }
  heads.forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-key');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
      renderTable();
      paintSort();
    });
  });
  paintSort();

  // ---- method + peers ----
  var c = R.constants;
  $('method-line').textContent =
    'Each row multiplies the protocol’s own TVL by the multiple its category peers already trade at — ' +
    'the category median, pulled toward the snapshot median by how many trading peers it has (k=' + c.peer_shrink_k + '), ' +
    'then by a maturity factor (' + c.maturity_floor.toFixed(2) + ' at listing to 1.0 at ' + Math.round(c.maturity_span_days / 365) + ' years with no token) ' +
    'and a momentum factor from the seven-day change, clamped to ' + c.growth_floor + '%…+' + c.growth_cap + '% and weighted ' + c.momentum_weight + '. ' +
    'The board ranks ' + R.stats.board_rows + ' of the ' + R.stats.pretoken_records + ' protocols that record no token, covers the watchlist of ' + R.stats.watchlist + ' as a floor, ' +
    'and ' + R.stats.rank_vs_tvl + ' of its ' + R.stats.board_rows + ' ranks sit more than ten places from where a plain TVL ranking would put them.';

  $('peers').innerHTML = R.live.slice(0, 24).map(function (p) {
    return '<span class="peer"><b>' + esc(p.name) + '</b><span>' + p.multiple.toFixed(2) + '×</span>' + usd(p.mcap_usd) + ' mcap</span>';
  }).join('');

  $('foot').textContent =
    'Data: ' + R.source + '. Snapshot ' + R.as_of + '. Values are the entry’s own claim, computed from this snapshot alone, and not investment advice.';

  renderMap();
  renderTable();
  renderDetail();

  // A screenshot view can ask for one protocol or one filter in the URL, so the three captures are reproducible.
  if (params.get('focus') === 'detail') {
    var target = find(state.slug);
    if (target) { select(target.slug); }
  }
})();
