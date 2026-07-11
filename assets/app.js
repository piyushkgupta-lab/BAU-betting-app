/* ==========================================================================
   Matchday Pool — app logic
   Parimutuel (pool) betting: everyone's stakes on a match form one pot.
   After a result, the pot (minus optional rake) splits among winners in
   proportion to their stake. Nobody — including the organizer — can ever
   be on the hook for more than what's actually in the pot.
   No build step. Firebase compat SDK + vanilla JS.
   ========================================================================== */

let db, auth, uid;
let participants = [];
let matches = [];
let bets = [];
let poolConfig = null;
let currentView = 'dashboard';
let adminUnlocked = sessionStorage.getItem('wcpool_admin_unlocked') === '1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const fmtINR = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Math.round(n || 0));
const fmtNum = (n) => new Intl.NumberFormat('en-IN').format(n);
const fmtMult = (n) => `×${Number(n).toFixed(2)}`;

function getMe() {
  return localStorage.getItem('wcpool_me') || '';
}
function setMe(id) {
  localStorage.setItem('wcpool_me', id);
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

// --------------------------------------------------------------------------
// Boot
// --------------------------------------------------------------------------
function boot() {
  if (typeof firebaseConfig === 'undefined') {
    renderSetupGate();
    return;
  }
  try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
    auth = firebase.auth();
  } catch (e) {
    renderSetupGate(e.message);
    return;
  }

  auth.signInAnonymously().catch((err) => {
    renderSetupGate('Firebase Auth error: ' + err.message + '. Did you enable Anonymous sign-in in the Firebase console?');
  });

  auth.onAuthStateChanged((user) => {
    if (!user) return;
    uid = user.uid;
    attachListeners();
    initShell();
  });
}

function renderSetupGate(err) {
  document.body.innerHTML = `
    <div class="setup-gate">
      <div class="brand" style="margin-bottom:18px">
        <div class="brand-eyebrow" style="color:#8a5a06">Setup needed</div>
        <div class="brand-title" style="color:#0a2e22;font-size:32px;">Matchday <span style="color:#f4a81d">Pool</span></div>
      </div>
      <div class="banner banner-warn">
        <div>
          <strong style="display:block;margin-bottom:4px;">Firebase isn't configured yet</strong>
          ${err ? `<div style="margin-bottom:8px">${err}</div>` : ''}
          This app needs a free Firebase project so everyone in your group sees the same live pool.
          Copy <code>firebase-config.sample.js</code> to <code>firebase-config.js</code>, fill in your project's
          keys, and reload. Full steps are in <code>README.md</code>.
        </div>
      </div>
    </div>`;
}

// --------------------------------------------------------------------------
// Firestore listeners
// --------------------------------------------------------------------------
function attachListeners() {
  db.collection('config').doc('settings').onSnapshot((doc) => {
    poolConfig = doc.exists ? doc.data() : null;
    renderHero();
    if (currentView === 'admin') renderAdmin();
  });

  db.collection('participants').orderBy('createdAt', 'asc').onSnapshot((snap) => {
    participants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderWhoBar();
    renderAll();
  });

  db.collection('matches').orderBy('kickoff', 'asc').onSnapshot((snap) => {
    matches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  });

  db.collection('bets').orderBy('createdAt', 'desc').onSnapshot((snap) => {
    bets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  });
}

function renderAll() {
  renderHero();
  if (currentView === 'dashboard') renderDashboard();
  if (currentView === 'matches') renderMatches();
  if (currentView === 'mybets') renderMyBets();
  if (currentView === 'settle') renderSettle();
  if (currentView === 'admin') renderAdmin();
}

// --------------------------------------------------------------------------
// Shell: tabs, who-bar, hero
// --------------------------------------------------------------------------
function initShell() {
  $$('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  renderWhoBar();
  renderAll();
}

function switchView(view) {
  currentView = view;
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderHero() {
  const name = poolConfig?.poolName || 'World Cup Pool';
  $('#poolName').innerHTML = `Matchday <span>Pool</span>`;
  $('#poolSubtitle').textContent = name !== 'World Cup Pool' ? name : 'FIFA World Cup 2026 · Friends pool';

  const totalStaked = bets.reduce((s, b) => s + Number(b.stakeINR || 0), 0);
  const openBets = bets.filter((b) => b.status === 'pending').length;
  const liveMatches = matches.filter((m) => m.status !== 'completed').length;
  const settledMatches = matches.filter((m) => m.status === 'completed').length;

  $('#scoreboardStrip').innerHTML = `
    <div class="score-chip"><div class="label">Pool staked</div><div class="value">${fmtINR(totalStaked)}</div><div class="sub">${fmtNum(bets.length)} bets total</div></div>
    <div class="score-chip"><div class="label">Open bets</div><div class="value">${fmtNum(openBets)}</div><div class="sub">awaiting results</div></div>
    <div class="score-chip"><div class="label">Matches tracked</div><div class="value">${fmtNum(matches.length)}</div><div class="sub">${liveMatches} upcoming/live · ${settledMatches} settled</div></div>
    <div class="score-chip"><div class="label">Players</div><div class="value">${fmtNum(participants.length)}</div><div class="sub">in this pool</div></div>
  `;
}

function renderWhoBar() {
  const me = getMe();
  const bar = $('#whoBar');
  const options = participants.map((p) => `<option value="${p.id}" ${p.id === me ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
  bar.innerHTML = `
    <span class="small-note">You're betting as:</span>
    <select id="whoSelect">
      <option value="">— choose your name —</option>
      ${options}
    </select>
    <button class="btn btn-ghost btn-small" id="addMeBtn" type="button">+ Add my name</button>
  `;
  $('#whoSelect').addEventListener('change', (e) => {
    setMe(e.target.value);
    renderAll();
  });
  $('#addMeBtn').addEventListener('click', () => promptAddParticipant());
}

function promptAddParticipant() {
  const name = prompt('Your name (as it should appear to the group):');
  if (!name || !name.trim()) return;
  db.collection('participants').add({ name: name.trim(), createdAt: firebase.firestore.FieldValue.serverTimestamp() })
    .then((ref) => { setMe(ref.id); toast(`Welcome, ${name.trim()}!`); })
    .catch((e) => toast('Could not add you: ' + e.message));
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --------------------------------------------------------------------------
// Parimutuel pool math
// --------------------------------------------------------------------------
// Everyone's stakes on a match form one pot, split three ways by outcome.
// After a result is locked in, the pot (minus optional rake) is divided
// among winners in proportion to their stake. If nobody backed the winning
// outcome, everybody is refunded in full (there's no pot to redistribute).

function poolTotals(matchId) {
  const t = { A: 0, draw: 0, B: 0, total: 0, countA: 0, countDraw: 0, countB: 0 };
  bets.filter((b) => b.matchId === matchId).forEach((b) => {
    const key = b.pick;
    t[key] += Number(b.stakeINR || 0);
    t['count' + (key === 'A' ? 'A' : key === 'B' ? 'B' : 'Draw')] += 1;
    t.total += Number(b.stakeINR || 0);
  });
  return t;
}

function rakePercent() {
  return Number(poolConfig?.rakePercent || 0);
}

// Multiplier a ₹1 stake on `outcomeKey` would currently return if the pool
// closed right now. Returns null if nobody has backed that outcome yet.
function currentMultiplier(matchId, outcomeKey) {
  const t = poolTotals(matchId);
  const backed = t[outcomeKey];
  if (!backed) return null;
  const distributable = t.total * (1 - rakePercent() / 100);
  return distributable / backed;
}

// --------------------------------------------------------------------------
// Dashboard
// --------------------------------------------------------------------------
function renderDashboard() {
  const el = $('#view-dashboard');
  const upcoming = matches.filter((m) => m.status !== 'completed').slice(0, 4);
  const recent = bets.slice(0, 5);
  const board = settlementRows().sort((a, b) => b.net - a.net).slice(0, 3);

  el.innerHTML = `
    <div class="section-head"><h2>Up next</h2><span class="hint"><a href="#" data-goto="matches">See all matches →</a></span></div>
    ${upcoming.length ? upcoming.map(matchCardHTML).join('') : emptyHTML('No matches added yet', 'Ask whoever\'s admin to add World Cup fixtures in the Admin tab.')}

    <div class="section-head"><h2>Leaderboard</h2><span class="hint"><a href="#" data-goto="settle">Full settle-up →</a></span></div>
    ${board.length ? `<table class="settle-table"><thead><tr><th>Player</th><th>Net</th></tr></thead><tbody>
      ${board.map((r) => `<tr><td class="settle-name">${escapeHtml(r.name)}</td><td class="settle-net ${r.net >= 0 ? 'net-pos' : 'net-neg'}">${r.net >= 0 ? '+' : ''}${fmtINR(r.net)}</td></tr>`).join('')}
      </tbody></table>` : emptyHTML('No settled bets yet', 'Once a match result is entered, standings show up here.')}

    <div class="section-head"><h2>Recent activity</h2></div>
    ${recent.length ? recent.map(betLineCompactHTML).join('') : emptyHTML('No bets placed yet', 'Head to Matches, pick your name, and place the first bet.')}
  `;
  wireGotoLinks(el);
  wireMatchCardEvents(el);
}

function betLineCompactHTML(b) {
  return `<div class="settle-line"><span>🎟️ <b>${escapeHtml(b.participantName)}</b> backed <b>${escapeHtml(b.pickLabel)}</b> in ${escapeHtml(b.matchLabel)}</span><span style="margin-left:auto;font-family:var(--font-mono)">${fmtINR(b.stakeINR)}</span></div>`;
}

function wireGotoLinks(root) {
  $$('[data-goto]', root).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); switchView(a.dataset.goto); }));
}

function emptyHTML(title, sub) {
  return `<div class="empty"><strong>${escapeHtml(title)}</strong>${escapeHtml(sub)}</div>`;
}

// --------------------------------------------------------------------------
// Matches + betting
// --------------------------------------------------------------------------
function stageLabel(m) {
  return m.stage || 'Match';
}

function kickoffLabel(iso) {
  if (!iso) return 'Kickoff TBD';
  const d = new Date(iso);
  return d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function refOddsLine(m) {
  if (!m.refOddsA && !m.refOddsDraw && !m.refOddsB) return '';
  const parts = [];
  if (m.refOddsA) parts.push(`${escapeHtml(m.teamA)} ${Number(m.refOddsA).toFixed(2)}`);
  if (m.refOddsDraw) parts.push(`Draw ${Number(m.refOddsDraw).toFixed(2)}`);
  if (m.refOddsB) parts.push(`${escapeHtml(m.teamB)} ${Number(m.refOddsB).toFixed(2)}`);
  return `<div class="small-note" style="text-align:center;margin-top:6px">Market reference (info only): ${parts.join(' · ')}</div>`;
}

function matchCardHTML(m) {
  const myBet = bets.find((b) => b.matchId === m.id && b.participantId === getMe());
  const statusClass = m.status === 'completed' ? 'status-completed' : m.status === 'locked' ? 'status-locked' : 'status-upcoming';
  const statusText = m.status === 'completed' ? 'Full time' : m.status === 'locked' ? 'Locked' : 'Upcoming';
  const totals = poolTotals(m.id);

  const outcomes = [
    { key: 'A', label: m.teamA },
    { key: 'draw', label: 'Draw' },
    { key: 'B', label: m.teamB },
  ];

  const canBet = m.status === 'upcoming';

  const oddsRow = outcomes.map((o) => {
    let cls = 'odds-btn';
    if (m.status === 'completed') {
      if (m.result === o.key) cls += ' won';
      else cls += ' lost';
    } else if (myBet && myBet.pick === o.key) {
      cls += ' selected';
    }
    const disabled = !canBet ? 'disabled' : '';
    const backed = totals[o.key];
    const mult = currentMultiplier(m.id, o.key);
    const multText = mult ? fmtMult(mult) : (backed === 0 ? 'be 1st' : '—');
    return `<button type="button" class="${cls}" data-match="${m.id}" data-pick="${o.key}" ${disabled}>
      <span class="k">${escapeHtml(o.label)}</span>
      <span class="v">${multText}</span>
      <span class="k" style="margin-top:2px">${backed ? fmtINR(backed) + ' backed' : 'no bets yet'}</span>
    </button>`;
  }).join('');

  const betForm = canBet ? `
    <div class="bet-inline" id="betform-${m.id}" style="display:none;margin-top:10px">
      <div class="form-row">
        <div class="field" style="margin-bottom:0">
          <label>Stake (₹)</label>
          <input type="number" min="10" step="10" placeholder="e.g. 200" id="stake-${m.id}">
        </div>
        <div class="field" style="margin-bottom:0;display:flex;align-items:flex-end">
          <button type="button" class="btn btn-amber btn-block" data-confirm-bet="${m.id}">Place bet</button>
        </div>
      </div>
      <p class="small-note" id="potential-${m.id}"></p>
    </div>` : '';

  const myBetNote = myBet
    ? `<p class="small-note" style="margin-top:8px">You backed <b>${escapeHtml(myBet.pickLabel)}</b> with ${fmtINR(myBet.stakeINR)} → <span class="chip chip-${myBet.status === 'refunded' ? 'pending' : myBet.status}">${myBet.status}</span>${myBet.status !== 'pending' ? ` · ${fmtINR(myBet.payout || 0)} back` : ''}</p>`
    : '';

  return `
    <div class="card match-card">
      <div class="match-top">
        <span class="stage">${escapeHtml(stageLabel(m))}</span>
        <span class="status-pill ${statusClass}">${statusText}</span>
      </div>
      <div class="match-body">
        <div class="teams-row">
          <span class="team-name">${escapeHtml(m.teamA)}</span>
          <span class="vs">vs</span>
          <span class="team-name">${escapeHtml(m.teamB)}</span>
        </div>
        <div class="kickoff-line">${kickoffLabel(m.kickoff)}${totals.total ? ` · pool ${fmtINR(totals.total)}` : ''}</div>
        <div class="odds-row">${oddsRow}</div>
        ${refOddsLine(m)}
        ${betForm}
        ${myBetNote}
      </div>
    </div>`;
}

function renderMatches() {
  const el = $('#view-matches');
  if (!matches.length) {
    el.innerHTML = emptyHTML('No matches yet', 'Go to the Admin tab to add World Cup fixtures.');
    return;
  }
  const upcoming = matches.filter((m) => m.status === 'upcoming');
  const locked = matches.filter((m) => m.status === 'locked');
  const completed = matches.filter((m) => m.status === 'completed').slice().reverse();

  el.innerHTML = `
    <div class="banner banner-info">This pool is <b>pot-based</b>: everyone's stakes on a match go into one pot. When the result lands, the pot splits among winners in proportion to their stake — so payouts always come from what's actually in the pot.</div>
    ${!getMe() ? `<div class="banner banner-warn">Pick your name above before placing bets.</div>` : ''}
    ${upcoming.length ? `<div class="section-head"><h2>Open for betting</h2></div>${upcoming.map(matchCardHTML).join('')}` : ''}
    ${locked.length ? `<div class="section-head"><h2>Locked</h2><span class="hint">Kickoff reached — betting closed</span></div>${locked.map(matchCardHTML).join('')}` : ''}
    ${completed.length ? `<div class="section-head"><h2>Full time</h2></div>${completed.map(matchCardHTML).join('')}` : ''}
  `;
  wireMatchCardEvents(el);
}

function wireMatchCardEvents(root) {
  $$('.odds-btn[data-match]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const matchId = btn.dataset.match;
      const pick = btn.dataset.pick;
      if (!getMe()) { toast('Pick your name at the top first'); return; }
      const form = document.getElementById(`betform-${matchId}`);
      if (!form) return;
      const isOpen = form.style.display !== 'none' && form.dataset.pick === pick;
      $$(`.odds-btn[data-match="${matchId}"]`, root).forEach((b) => b.classList.remove('selected'));
      if (isOpen) {
        form.style.display = 'none';
        return;
      }
      btn.classList.add('selected');
      form.style.display = 'block';
      form.dataset.pick = pick;
      const m = matches.find((x) => x.id === matchId);
      const pickLabel = pick === 'A' ? m.teamA : pick === 'B' ? m.teamB : 'Draw';
      const stakeInput = document.getElementById(`stake-${matchId}`);
      const updatePotential = () => {
        const stake = Number(stakeInput.value || 0);
        const mult = currentMultiplier(matchId, pick);
        const note = document.getElementById(`potential-${matchId}`);
        if (!stake) {
          note.textContent = mult ? `Current pool multiplier for ${pickLabel}: ${fmtMult(mult)} — this moves as more bets come in.` : `No one's backed ${pickLabel} yet — if you're first, you set the early multiplier.`;
          return;
        }
        if (mult) {
          note.textContent = `At today's pool split, roughly ${fmtINR(stake * mult)} back if ${pickLabel} wins. This is a live estimate — it shifts as more people bet, including you.`;
        } else {
          note.textContent = `You'd be first to back ${pickLabel} — your payout depends on how much others stake on every outcome before the pool locks.`;
        }
      };
      stakeInput.addEventListener('input', updatePotential);
      updatePotential();
      stakeInput.focus();
    });
  });

  $$('[data-confirm-bet]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const matchId = btn.dataset.confirmBet;
      const form = document.getElementById(`betform-${matchId}`);
      const pick = form.dataset.pick;
      const stakeInput = document.getElementById(`stake-${matchId}`);
      const stake = Number(stakeInput.value || 0);
      if (!pick) { toast('Choose an outcome first'); return; }
      if (!stake || stake <= 0) { toast('Enter a stake amount'); return; }
      placeBet(matchId, pick, stake);
    });
  });
}

function placeBet(matchId, pick, stake) {
  const me = participants.find((p) => p.id === getMe());
  const m = matches.find((x) => x.id === matchId);
  if (!me || !m) { toast('Something went wrong — refresh and try again'); return; }
  if (m.status !== 'upcoming') { toast('Betting is closed for this match'); return; }

  const pickLabel = pick === 'A' ? m.teamA : pick === 'B' ? m.teamB : 'Draw';

  db.collection('bets').add({
    participantId: me.id,
    participantName: me.name,
    matchId: m.id,
    matchLabel: `${m.teamA} vs ${m.teamB}`,
    pick,
    pickLabel,
    stakeINR: stake,
    status: 'pending',
    payout: null,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
  }).then(() => {
    toast(`Bet placed: ${fmtINR(stake)} on ${pickLabel}`);
  }).catch((e) => toast('Could not place bet: ' + e.message));
}

// --------------------------------------------------------------------------
// My bets
// --------------------------------------------------------------------------
function ticketHTML(b) {
  const chipClass = b.status === 'won' ? 'chip-won' : b.status === 'lost' ? 'chip-lost' : 'chip-pending';
  const resultLine = b.status === 'pending'
    ? `Pool multiplier right now: ${(() => { const m = currentMultiplier(b.matchId, b.pick); return m ? fmtMult(m) : '—'; })()}`
    : b.status === 'won' ? `Won — ${fmtINR(b.payout)} back`
    : b.status === 'refunded' ? `Refunded — ${fmtINR(b.payout)} back`
    : `Lost — ₹0 back`;
  return `
    <div class="ticket">
      <div class="ticket-main">
        <div class="ticket-row1"><span class="ticket-who">${escapeHtml(b.matchLabel)}</span><span class="ticket-when">${b.createdAt?.toDate ? b.createdAt.toDate().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''}</span></div>
        <div class="ticket-match">Backed <b>${escapeHtml(b.pickLabel)}</b></div>
        <div class="ticket-meta"><span>Stake <b>${fmtINR(b.stakeINR)}</b></span><span>${resultLine}</span></div>
        <div class="ticket-result"><span class="chip ${chipClass}">${b.status}</span></div>
      </div>
      <div class="ticket-stub">
        <span class="amt">${fmtINR(b.stakeINR)}</span>
        <span class="lbl">Stake</span>
      </div>
    </div>`;
}

function renderMyBets() {
  const el = $('#view-mybets');
  const me = getMe();
  if (!me) { el.innerHTML = emptyHTML('Pick your name first', 'Use the selector at the top of the page to choose who you are.'); return; }
  const mine = bets.filter((b) => b.participantId === me);
  if (!mine.length) { el.innerHTML = emptyHTML('No bets yet', 'Go to Matches and back a result to see your slips here.'); return; }

  const staked = mine.reduce((s, b) => s + Number(b.stakeINR), 0);
  const settled = mine.filter((b) => b.status !== 'pending');
  const net = settled.reduce((s, b) => s + (Number(b.payout || 0) - Number(b.stakeINR)), 0);

  el.innerHTML = `
    <div class="section-head"><h2>My bets</h2><span class="hint">${mine.length} slips · ${fmtINR(staked)} staked</span></div>
    <div class="scoreboard-strip" style="margin:0 0 16px">
      <div class="score-chip" style="background:#0e3d2c"><div class="label">Settled net</div><div class="value" style="color:${net>=0?'#8ee6b0':'#ffb3a3'}">${net>=0?'+':''}${fmtINR(net)}</div><div class="sub">won − lost so far</div></div>
    </div>
    ${mine.map(ticketHTML).join('')}
  `;
}

// --------------------------------------------------------------------------
// Settlement
// --------------------------------------------------------------------------
function settlementRows() {
  const byPerson = {};
  participants.forEach((p) => { byPerson[p.id] = { name: p.name, staked: 0, returned: 0, pending: 0 }; });
  bets.forEach((b) => {
    if (!byPerson[b.participantId]) byPerson[b.participantId] = { name: b.participantName, staked: 0, returned: 0, pending: 0 };
    if (b.status === 'pending') { byPerson[b.participantId].pending += Number(b.stakeINR); return; }
    byPerson[b.participantId].staked += Number(b.stakeINR);
    byPerson[b.participantId].returned += Number(b.payout || 0);
  });
  return Object.values(byPerson).map((r) => ({ ...r, net: r.returned - r.staked }));
}

function renderSettle() {
  const el = $('#view-settle');
  const rows = settlementRows().sort((a, b) => b.net - a.net);
  const anySettled = rows.some((r) => r.staked > 0);

  const table = rows.length ? `
    <table class="settle-table">
      <thead><tr><th>Player</th><th>Staked (settled)</th><th>Returned</th><th>Net</th></tr></thead>
      <tbody>
        ${rows.map((r) => `<tr>
          <td class="settle-name">${escapeHtml(r.name)}</td>
          <td>${fmtINR(r.staked)}</td>
          <td>${fmtINR(r.returned)}</td>
          <td class="settle-net ${r.net >= 0 ? 'net-pos' : 'net-neg'}">${r.net >= 0 ? '+' : ''}${fmtINR(r.net)}</td>
        </tr>`).join('')}
      </tbody>
    </table>` : emptyHTML('Nothing to settle yet', 'Once matches are marked complete, this table fills in.');

  const plan = rows.filter((r) => r.net !== 0).map((r) => {
    if (r.net > 0) return `<div class="settle-line">🏦 Pool organizer pays <b>${escapeHtml(r.name)}</b><span class="arrow" style="margin-left:auto">${fmtINR(r.net)}</span></div>`;
    return `<div class="settle-line"><b>${escapeHtml(r.name)}</b> pays pool organizer<span class="arrow" style="margin-left:auto">${fmtINR(-r.net)}</span></div>`;
  }).join('');

  const orgPosition = -rows.reduce((s, r) => s + r.net, 0);

  el.innerHTML = `
    <div class="section-head"><h2>Settle up</h2><span class="hint">Based on completed matches only</span></div>
    <div class="banner banner-info">
      Pot-based settlement: for each match, every stake goes into one pot${rakePercent() ? ` (minus a ${rakePercent()}% rake)` : ''}
      and winners split it in proportion to their stake. One person (the organizer) still needs to physically collect and pay out —
      this table is that ledger, not an automatic transfer. If nobody backed the winning outcome on a match, everyone on it gets a full refund.
    </div>
    ${table}
    ${anySettled ? `<div class="section-head"><h2>Who pays whom</h2></div><div class="settle-plan">${plan || emptyHTML('All settled', 'Nobody currently owes anybody.')}</div>
    ${rakePercent() ? `<p class="small-note" style="margin-top:10px">Organizer's net position: <b>${orgPosition >= 0 ? '+' : ''}${fmtINR(orgPosition)}</b> (from the ${rakePercent()}% rake, plus/minus rounding).</p>` : `<p class="small-note" style="margin-top:10px">Organizer's net position: <b>${orgPosition >= 0 ? '+' : ''}${fmtINR(orgPosition)}</b> (rounding only — pot-based payouts always net to zero otherwise).</p>`}` : ''}
  `;
}

// --------------------------------------------------------------------------
// Admin
// --------------------------------------------------------------------------
function renderAdmin() {
  const el = $('#view-admin');

  if (!poolConfig) {
    el.innerHTML = `
      <div class="section-head"><h2>First-time setup</h2></div>
      <div class="card">
        <p class="small-note">Nobody has set up this pool yet. Choose a name for the pool and an admin PIN — anyone with the PIN can add matches and enter results.</p>
        <div class="field"><label>Pool name</label><input type="text" id="setupPoolName" placeholder="e.g. Sunday Night Betting Club"></div>
        <div class="field"><label>Admin PIN (share only with people you trust to enter results)</label><input type="password" id="setupPin" placeholder="4+ digits or a word"></div>
        <button class="btn btn-primary" id="setupSaveBtn">Create pool</button>
      </div>`;
    $('#setupSaveBtn').addEventListener('click', () => {
      const poolName = $('#setupPoolName').value.trim() || 'World Cup Pool';
      const pin = $('#setupPin').value.trim();
      if (!pin) { toast('Set a PIN first'); return; }
      db.collection('config').doc('settings').set({ poolName, adminPin: pin, rakePercent: 0 }).then(() => {
        adminUnlocked = true;
        sessionStorage.setItem('wcpool_admin_unlocked', '1');
        toast('Pool created!');
      });
    });
    return;
  }

  if (!adminUnlocked) {
    el.innerHTML = `
      <div class="section-head"><h2>Admin</h2></div>
      <div class="card">
        <p class="small-note">Enter the pool's admin PIN to manage matches and results.</p>
        <div class="field"><label>Admin PIN</label><input type="password" id="pinInput"></div>
        <button class="btn btn-primary" id="pinSubmit">Unlock</button>
      </div>`;
    $('#pinSubmit').addEventListener('click', () => {
      if ($('#pinInput').value === poolConfig.adminPin) {
        adminUnlocked = true;
        sessionStorage.setItem('wcpool_admin_unlocked', '1');
        renderAdmin();
      } else {
        toast('Wrong PIN');
      }
    });
    return;
  }

  el.innerHTML = `
    <div class="section-head"><h2>Add a match</h2></div>
    <div class="card">
      <div class="form-row">
        <div class="field"><label>Team A</label><input type="text" id="mTeamA" placeholder="e.g. Argentina"></div>
        <div class="field"><label>Team B</label><input type="text" id="mTeamB" placeholder="e.g. France"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>Stage</label><input type="text" id="mStage" placeholder="e.g. Quarter-final"></div>
        <div class="field"><label>Kickoff</label><input type="datetime-local" id="mKickoff"></div>
      </div>
      <p class="helptext">Payouts come entirely from what your group stakes on this match — no odds needed to add it. You can optionally add reference odds below, shown to bettors as context only (never used to calculate payouts).</p>
      <div class="form-row" style="grid-template-columns:1fr 1fr 1fr">
        <div class="field"><label>Reference: A win <span class="small-note">(optional)</span></label><input type="number" step="0.01" min="1" id="mRefA" placeholder="1.57"></div>
        <div class="field"><label>Reference: Draw <span class="small-note">(optional)</span></label><input type="number" step="0.01" min="1" id="mRefDraw" placeholder="3.80"></div>
        <div class="field"><label>Reference: B win <span class="small-note">(optional)</span></label><input type="number" step="0.01" min="1" id="mRefB" placeholder="6.00"></div>
      </div>
      <button class="btn btn-primary" id="addMatchBtn">Add match</button>
    </div>

    <div class="section-head"><h2>Manage matches</h2></div>
    ${matches.length ? matches.map(adminMatchCardHTML).join('') : emptyHTML('No matches yet', 'Add one above.')}

    <div class="section-head"><h2>Players</h2></div>
    <div class="card">
      ${participants.length ? participants.map((p) => `
        <div class="settle-line"><span>${escapeHtml(p.name)}</span>
          <button class="btn btn-ghost btn-small" style="margin-left:auto" data-remove-participant="${p.id}">Remove</button>
        </div>`).join('') : `<p class="small-note">No players yet — anyone can add themselves from the top of the page.</p>`}
      <div class="field" style="margin-top:12px"><label>Add a player manually</label>
        <div class="btn-row"><input type="text" id="newParticipantName" placeholder="Name" style="flex:1"><button class="btn btn-ghost" id="addParticipantBtn">Add</button></div>
      </div>
    </div>

    <div class="section-head"><h2>Pool settings</h2></div>
    <div class="card">
      <div class="field"><label>Pool name</label><input type="text" id="poolNameInput" value="${escapeHtml(poolConfig.poolName || '')}"></div>
      <button class="btn btn-ghost" id="savePoolName">Save name</button>
      <div class="divider"></div>
      <div class="field">
        <label>Rake % (optional)</label>
        <input type="number" min="0" max="20" step="1" id="rakeInput" value="${poolConfig.rakePercent || 0}">
        <p class="helptext">Percentage taken off the top of each pot before winners are paid — e.g. to cover UPI fees or a small organizer margin. Most friend pools leave this at 0, so every rupee staked comes back out to winners.</p>
      </div>
      <button class="btn btn-ghost" id="saveRake">Save rake</button>
      <div class="divider"></div>
      <button class="btn btn-ghost btn-small" id="lockOutAdmin">Lock admin for this browser</button>
    </div>
  `;

  wireAdminEvents(el);
}

function adminMatchCardHTML(m) {
  const totals = poolTotals(m.id);
  return `
    <div class="card match-card">
      <div class="match-top"><span class="stage">${escapeHtml(stageLabel(m))}</span><span class="status-pill status-${m.status}">${m.status}</span></div>
      <div class="match-body">
        <div class="teams-row"><span class="team-name">${escapeHtml(m.teamA)}</span><span class="vs">vs</span><span class="team-name">${escapeHtml(m.teamB)}</span></div>
        <div class="kickoff-line">${kickoffLabel(m.kickoff)}</div>
        <div class="odds-row" style="margin-top:10px">
          <div class="odds-btn" style="cursor:default"><span class="k">${escapeHtml(m.teamA)}</span><span class="v" style="font-size:14px">${fmtINR(totals.A)}</span><span class="k">${totals.countA} bet${totals.countA===1?'':'s'}</span></div>
          <div class="odds-btn" style="cursor:default"><span class="k">Draw</span><span class="v" style="font-size:14px">${fmtINR(totals.draw)}</span><span class="k">${totals.countDraw} bet${totals.countDraw===1?'':'s'}</span></div>
          <div class="odds-btn" style="cursor:default"><span class="k">${escapeHtml(m.teamB)}</span><span class="v" style="font-size:14px">${fmtINR(totals.B)}</span><span class="k">${totals.countB} bet${totals.countB===1?'':'s'}</span></div>
        </div>
        <p class="small-note" style="margin-top:6px">Total pool: <b>${fmtINR(totals.total)}</b></p>
        <div class="match-actions">
          ${m.status === 'upcoming' ? `<button class="btn btn-ghost btn-small" data-lock="${m.id}">Lock betting</button>` : ''}
          ${m.status === 'locked' ? `<button class="btn btn-ghost btn-small" data-reopen="${m.id}">Reopen betting</button>` : ''}
          ${m.status !== 'completed' ? `
            <button class="btn btn-primary btn-small" data-result="${m.id}" data-r="A">Result: ${escapeHtml(m.teamA)} won</button>
            <button class="btn btn-primary btn-small" data-result="${m.id}" data-r="draw">Result: Draw</button>
            <button class="btn btn-primary btn-small" data-result="${m.id}" data-r="B">Result: ${escapeHtml(m.teamB)} won</button>
          ` : `<button class="btn btn-ghost btn-small" data-reopen-result="${m.id}">Reopen (undo result)</button>`}
          <button class="btn btn-danger btn-small" data-delete-match="${m.id}">Delete</button>
        </div>
      </div>
    </div>`;
}

function wireAdminEvents(root) {
  $('#addMatchBtn')?.addEventListener('click', () => {
    const teamA = $('#mTeamA').value.trim();
    const teamB = $('#mTeamB').value.trim();
    const stage = $('#mStage').value.trim();
    const kickoff = $('#mKickoff').value;
    const refOddsA = Number($('#mRefA').value) || null;
    const refOddsDraw = Number($('#mRefDraw').value) || null;
    const refOddsB = Number($('#mRefB').value) || null;
    if (!teamA || !teamB) { toast('Enter both team names'); return; }
    db.collection('matches').add({
      teamA, teamB, stage, kickoff: kickoff ? new Date(kickoff).toISOString() : null,
      refOddsA, refOddsDraw, refOddsB,
      status: 'upcoming', result: null,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    }).then(() => {
      toast('Match added');
      ['#mTeamA', '#mTeamB', '#mStage', '#mRefA', '#mRefDraw', '#mRefB'].forEach((s) => { const i = $(s); if (i) i.value = ''; });
    });
  });

  $$('[data-lock]', root).forEach((btn) => btn.addEventListener('click', () => db.collection('matches').doc(btn.dataset.lock).update({ status: 'locked' }).then(() => toast('Betting locked'))));
  $$('[data-reopen]', root).forEach((btn) => btn.addEventListener('click', () => db.collection('matches').doc(btn.dataset.reopen).update({ status: 'upcoming' }).then(() => toast('Betting reopened'))));

  $$('[data-result]', root).forEach((btn) => btn.addEventListener('click', () => {
    const matchId = btn.dataset.result;
    const result = btn.dataset.r;
    const t = poolTotals(matchId);
    const winnerBacked = t[result];
    const msg = winnerBacked
      ? `Lock in this result? The ${fmtINR(t.total)} pool will split among everyone who backed this outcome.`
      : `Lock in this result? Nobody backed this outcome, so everyone on this match will be refunded in full.`;
    if (!confirm(msg)) return;
    settleMatch(matchId, result);
  }));

  $$('[data-reopen-result]', root).forEach((btn) => btn.addEventListener('click', () => {
    const matchId = btn.dataset.reopenResult;
    if (!confirm('Undo this result? All bets on this match go back to pending and payouts are cleared.')) return;
    reopenMatch(matchId);
  }));

  $$('[data-delete-match]', root).forEach((btn) => btn.addEventListener('click', () => {
    if (!confirm('Delete this match? Existing bets on it will stay in history but lose their match link.')) return;
    db.collection('matches').doc(btn.dataset.deleteMatch).delete().then(() => toast('Match deleted'));
  }));

  $$('[data-remove-participant]', root).forEach((btn) => btn.addEventListener('click', () => {
    if (!confirm('Remove this player from the pool?')) return;
    db.collection('participants').doc(btn.dataset.removeParticipant).delete().then(() => toast('Player removed'));
  }));

  $('#addParticipantBtn')?.addEventListener('click', () => {
    const name = $('#newParticipantName').value.trim();
    if (!name) return;
    db.collection('participants').add({ name, createdAt: firebase.firestore.FieldValue.serverTimestamp() }).then(() => { $('#newParticipantName').value = ''; toast('Player added'); });
  });

  $('#savePoolName')?.addEventListener('click', () => {
    db.collection('config').doc('settings').update({ poolName: $('#poolNameInput').value.trim() }).then(() => toast('Saved'));
  });

  $('#saveRake')?.addEventListener('click', () => {
    const v = Math.max(0, Math.min(20, Number($('#rakeInput').value) || 0));
    db.collection('config').doc('settings').update({ rakePercent: v }).then(() => toast('Rake updated'));
  });

  $('#lockOutAdmin')?.addEventListener('click', () => {
    sessionStorage.removeItem('wcpool_admin_unlocked');
    adminUnlocked = false;
    renderAdmin();
  });
}

function settleMatch(matchId, result) {
  db.collection('bets').where('matchId', '==', matchId).get().then((snap) => {
    const betsForMatch = snap.docs.map((d) => ({ ref: d.ref, ...d.data() }));
    const totals = { A: 0, draw: 0, B: 0, total: 0 };
    betsForMatch.forEach((b) => { totals[b.pick] += Number(b.stakeINR || 0); totals.total += Number(b.stakeINR || 0); });

    const winnerBacked = totals[result];
    const rake = rakePercent();
    const distributable = totals.total * (1 - rake / 100);
    const multiplier = winnerBacked ? distributable / winnerBacked : 0;

    const batch = db.batch();
    batch.update(db.collection('matches').doc(matchId), { status: 'completed', result });

    betsForMatch.forEach((b) => {
      if (!winnerBacked) {
        batch.update(b.ref, { status: 'refunded', payout: Number(b.stakeINR) });
      } else if (b.pick === result) {
        batch.update(b.ref, { status: 'won', payout: Math.round(Number(b.stakeINR) * multiplier) });
      } else {
        batch.update(b.ref, { status: 'lost', payout: 0 });
      }
    });

    return batch.commit();
  }).then(() => toast('Result saved — pool settled')).catch((e) => toast('Error: ' + e.message));
}

function reopenMatch(matchId) {
  db.collection('matches').doc(matchId).update({ status: 'locked', result: null }).then(() => {
    return db.collection('bets').where('matchId', '==', matchId).get();
  }).then((snap) => {
    const batch = db.batch();
    snap.docs.forEach((d) => batch.update(d.ref, { status: 'pending', payout: null }));
    return batch.commit();
  }).then(() => toast('Result undone')).catch((e) => toast('Error: ' + e.message));
}

// --------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', boot);
