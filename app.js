const OLLAMA_URL = 'http://localhost:11434/api/chat';
const FANTASY_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
const DB_REFRESH_TTL_MS = 2 * 60 * 60 * 1000;

const NFL_TEAMS = [
  { abbr: 'ARI', name: 'Arizona Cardinals', id: 22 },
  { abbr: 'ATL', name: 'Atlanta Falcons', id: 1 },
  { abbr: 'BAL', name: 'Baltimore Ravens', id: 33 },
  { abbr: 'BUF', name: 'Buffalo Bills', id: 2 },
  { abbr: 'CAR', name: 'Carolina Panthers', id: 29 },
  { abbr: 'CHI', name: 'Chicago Bears', id: 3 },
  { abbr: 'CIN', name: 'Cincinnati Bengals', id: 4 },
  { abbr: 'CLE', name: 'Cleveland Browns', id: 5 },
  { abbr: 'DAL', name: 'Dallas Cowboys', id: 6 },
  { abbr: 'DEN', name: 'Denver Broncos', id: 7 },
  { abbr: 'DET', name: 'Detroit Lions', id: 8 },
  { abbr: 'GB', name: 'Green Bay Packers', id: 9 },
  { abbr: 'HOU', name: 'Houston Texans', id: 34 },
  { abbr: 'IND', name: 'Indianapolis Colts', id: 11 },
  { abbr: 'JAX', name: 'Jacksonville Jaguars', id: 30 },
  { abbr: 'KC', name: 'Kansas City Chiefs', id: 12 },
  { abbr: 'LV', name: 'Las Vegas Raiders', id: 13 },
  { abbr: 'LAC', name: 'Los Angeles Chargers', id: 24 },
  { abbr: 'LAR', name: 'Los Angeles Rams', id: 14 },
  { abbr: 'MIA', name: 'Miami Dolphins', id: 15 },
  { abbr: 'MIN', name: 'Minnesota Vikings', id: 16 },
  { abbr: 'NE', name: 'New England Patriots', id: 17 },
  { abbr: 'NO', name: 'New Orleans Saints', id: 18 },
  { abbr: 'NYG', name: 'New York Giants', id: 19 },
  { abbr: 'NYJ', name: 'New York Jets', id: 20 },
  { abbr: 'PHI', name: 'Philadelphia Eagles', id: 21 },
  { abbr: 'PIT', name: 'Pittsburgh Steelers', id: 23 },
  { abbr: 'SF', name: 'San Francisco 49ers', id: 25 },
  { abbr: 'SEA', name: 'Seattle Seahawks', id: 26 },
  { abbr: 'TB', name: 'Tampa Bay Buccaneers', id: 27 },
  { abbr: 'TEN', name: 'Tennessee Titans', id: 10 },
  { abbr: 'WAS', name: 'Washington Commanders', id: 28 },
];

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let cachedArticles = [];
let cachedTrending = [];
let cachedPlayersMap = {};
let weeklyStatsCache = {}; // { "2026_1": { playerId: { ...stats } } }
let activeSeason = String(new Date().getFullYear());
let currentNflWeek = 18;
let activePlatform = localStorage.getItem('ff_platform') || 'ESPN';
let filmChatHistory = [];
let activeAbortController = null;
let lastInspectedPlayer = null;

// Platform Switcher
const platBtns = document.querySelectorAll('.plat-btn');
function applyPlatformUI() {
  platBtns.forEach((b) => b.classList.toggle('active', b.dataset.platform === activePlatform));
  document.getElementById('trendingTitle').textContent =
    activePlatform === 'ESPN'
      ? 'Hot Waiver Pickups (Click any player for weekly stats & fantasy points · ESPN Mode)'
      : 'Trending Waiver Adds (Click any player for weekly stats & fantasy points · Sleeper)';
  document.getElementById('syncCardTitle').textContent = `Connect ${activePlatform} League`;
  document.getElementById('leagueIdInput').placeholder =
    activePlatform === 'ESPN'
      ? 'Enter 6-to-8 digit ESPN League ID (e.g. 1234567)...'
      : 'Enter 18-digit Sleeper League ID...';
  document.getElementById('syncCardHint').textContent =
    activePlatform === 'ESPN'
      ? 'Auto-imports public ESPN league size, roster slots, and custom scoring multipliers.'
      : 'Auto-imports Sleeper league size, roster positions, and custom scoring settings.';

  const guideTitle = document.getElementById('guideTitle');
  const guideSteps = document.getElementById('guideSteps');
  if (activePlatform === 'ESPN') {
    guideTitle.textContent = 'How to Find Your ESPN League ID & Make It Readable (Step-by-Step)';
    guideSteps.innerHTML =
      `<li><strong>On Web Browser:</strong> Open <code>fantasy.espn.com</code>, click your league, and look at the URL: <code>fantasy.espn.com/football/league?leagueId=<strong>1234567</strong></code>. Copy only the numbers after <code>leagueId=</code>.</li>` +
      `<li><strong>On ESPN Mobile App:</strong> Open your league → tap the <strong>League</strong> tab → tap <strong>League Info</strong> to view your League ID.</li>` +
      `<li><strong>If Auto-Import Says Private (401/403):</strong> Your commissioner has <em>Make League Viewable to Public</em> set to <strong>No</strong>. Ask your commissioner to toggle it on (read-only), or paste your custom rules into the box below.</li>`;
  } else {
    guideTitle.textContent = 'How to Find Your Sleeper League ID (Step-by-Step)';
    guideSteps.innerHTML =
      `<li><strong>On Web Browser:</strong> Open <code>sleeper.com/leagues</code>, select your league, and copy the 18-digit number at the end of the URL.</li>` +
      `<li><strong>On Sleeper Mobile App:</strong> Open your league → tap the <strong>Settings gear</strong> → scroll to <strong>General</strong> → tap <strong>Copy League ID</strong>.</li>` +
      `<li><strong>Instant Import:</strong> Paste the ID below and click <strong>Import League Rules</strong>.</li>`;
  }
}
platBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    activePlatform = btn.dataset.platform;
    localStorage.setItem('ff_platform', activePlatform);
    applyPlatformUI();
  });
});
applyPlatformUI();

// Persist user settings locally
const customRulesInput = document.getElementById('customRulesInput');
const leagueIdInput = document.getElementById('leagueIdInput');
const myConfirmedPicks = document.getElementById('myConfirmedPicks');
const teamNameInput = document.getElementById('teamNameInput');
const rosterInput = document.getElementById('rosterInput');
const filterToggle = document.getElementById('filterToggle');
const scoringSelect = document.getElementById('scoringSelect');

customRulesInput.value = localStorage.getItem('ff_custom_rules') || '';
leagueIdInput.value = localStorage.getItem('ff_league_id') || '';
myConfirmedPicks.value = localStorage.getItem('ff_confirmed_picks') || '';
teamNameInput.value = localStorage.getItem('ff_team_name') || '';
rosterInput.value = localStorage.getItem('ff_roster') || '';
if (localStorage.getItem('ff_scoring')) scoringSelect.value = localStorage.getItem('ff_scoring');

customRulesInput.addEventListener('input', () => localStorage.setItem('ff_custom_rules', customRulesInput.value));
leagueIdInput.addEventListener('input', () => localStorage.setItem('ff_league_id', leagueIdInput.value));
myConfirmedPicks.addEventListener('input', () => localStorage.setItem('ff_confirmed_picks', myConfirmedPicks.value));
teamNameInput.addEventListener('input', () => localStorage.setItem('ff_team_name', teamNameInput.value));
scoringSelect.addEventListener('change', () => {
  localStorage.setItem('ff_scoring', scoringSelect.value);
  if (lastInspectedPlayer && !document.getElementById('inspectorCard').classList.contains('hidden')) {
    inspectPlayer(lastInspectedPlayer);
  }
});

// Tab switching
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab, .panel').forEach((el) => el.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Roster / Watchlist live filter & highlight
function getWatchTerms() {
  return rosterInput.value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

rosterInput.addEventListener('input', () => {
  localStorage.setItem('ff_roster', rosterInput.value);
  renderWire();
});
filterToggle.addEventListener('change', renderWire);

async function syncNflSeason() {
  try {
    const res = await fetch('https://api.sleeper.app/v1/state/nfl');
    if (res.ok) {
      const state = await res.json();
      if (state.season) activeSeason = String(state.season);
      if (state.week && state.season_type === 'regular') {
        currentNflWeek = Math.min(18, Math.max(1, Number(state.week)));
      } else {
        currentNflWeek = 18;
      }
      document.getElementById('seasonBadge').textContent = `${activeSeason} SEASON · READ-ONLY CO-PILOT`;
    }
  } catch (_) {}
}

// Import League Settings & Commissioner Rules
document.getElementById('fetchLeagueBtn').addEventListener('click', async () => {
  const id = leagueIdInput.value.trim().replace(/[^0-9]/g, '');
  const statusEl = document.getElementById('leagueSyncStatus');
  if (!id) {
    statusEl.textContent = 'Enter a numeric League ID first (see guide above).';
    return;
  }
  leagueIdInput.value = id;
  statusEl.textContent = `Fetching ${activePlatform} league rules...`;

  try {
    if (activePlatform === 'Sleeper') {
      const res = await fetch(`https://api.sleeper.app/v1/league/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error(`Sleeper returned ${res.status}`);
      const lg = await res.json();
      if (!lg || !lg.settings) throw new Error('League not found.');

      document.getElementById('teamCountSelect').value = String(lg.total_rosters || 12);
      const rec = lg.scoring_settings?.rec ?? 1;
      scoringSelect.value = rec === 1 ? 'PPR' : rec === 0.5 ? 'Half-PPR' : 'Standard';
      localStorage.setItem('ff_scoring', scoringSelect.value);

      const slots = (lg.roster_positions || []).filter((p) => p !== 'BN').join(', ');
      const passTd = lg.scoring_settings?.pass_td ?? 4;
      const teBonus = lg.scoring_settings?.bonus_rec_te ?? 0;
      const summary =
        `League: ${lg.name} (${lg.total_rosters}-Team Sleeper)\n` +
        `Starting Lineup: ${slots}\n` +
        `Scoring: ${rec} PPR | Pass TD: ${passTd} pts | TE Rec Bonus: +${teBonus} pts`;
      customRulesInput.value = summary;
      localStorage.setItem('ff_custom_rules', summary);
      statusEl.textContent = `Imported "${lg.name}" rules (synced ${scoringSelect.value} scoring across the app).`;
    } else {
      const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${activeSeason}/segments/0/leagues/${encodeURIComponent(id)}?view=mSettings`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(
          `ESPN returned ${res.status} — this league is Private. Ask your commissioner to toggle "Make League Viewable to Public" on, or paste rules below.`
        );
      }
      const data = await res.json();
      const s = data.settings || {};
      const size = s.size || 12;
      document.getElementById('teamCountSelect').value = String(size);

      const items = s.scoringSettings?.scoringItems || [];
      const recItem = items.find((i) => i.statId === 53);
      const recPts = recItem ? recItem.points : 0;
      scoringSelect.value = recPts >= 1 ? 'PPR' : recPts >= 0.5 ? 'Half-PPR' : 'Standard';
      localStorage.setItem('ff_scoring', scoringSelect.value);

      const passTdItem = items.find((i) => i.statId === 4);
      const summary =
        `League: ${s.name || 'ESPN League'} (${size}-Team ESPN)\n` +
        `Reception Points: ${recPts} PPR | Pass TD: ${passTdItem ? passTdItem.points : 4} pts\n` +
        `Custom Scoring Items Active: ${items.length}`;
      customRulesInput.value = summary;
      localStorage.setItem('ff_custom_rules', summary);
      statusEl.textContent = `Imported "${s.name || id}" ESPN settings (synced ${scoringSelect.value} scoring).`;
    }
  } catch (err) {
    statusEl.textContent = err.message;
  }
});

// Fast text-only streaming Ollama helper
async function streamOllamaChat(messages, onChunk, signal = null) {
  const model = document.getElementById('modelSelect').value || 'gemma3:4b';
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      options: { num_ctx: 16384, temperature: 0.15, num_predict: 800 },
      options: {
        num_predict: 650,
        temperature: 0.2,
      },
      messages,
    }),
  });

  if (!res.ok) {
    let detail = '';
    try { detail = await res.text(); } catch (_) {}
    throw new Error(`Ollama returned ${res.status}${detail ? ': ' + detail.slice(0, 220) : ` (is ${model} running?)`}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      if (chunk.message?.content) {
        fullText += chunk.message.content;
        onChunk(fullText);
      }
    }
  }
  return fullText;
}

// Fetch & cache live NFL players (2-hour TTL)
async function getPlayersMap(forceRefresh = false) {
  const dbStatus = document.getElementById('dbStatus');
  const cachedTime = Number(localStorage.getItem('ff_players_v3_ts') || 0);
  const cachedData = localStorage.getItem('ff_players_v3_map');

  if (!forceRefresh && cachedData && Date.now() - cachedTime < DB_REFRESH_TTL_MS) {
    cachedPlayersMap = JSON.parse(cachedData);
    if (dbStatus) dbStatus.textContent = `NFL DB synced ${new Date(cachedTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    return cachedPlayersMap;
  }

  if (dbStatus) dbStatus.textContent = 'Syncing mid-season trades, retirements & injuries...';
  const res = await fetch('https://api.sleeper.app/v1/players/nfl');
  const allPlayers = await res.json();
  const slim = {};
  for (const [id, p] of Object.entries(allPlayers)) {
    if (p.active && FANTASY_POSITIONS.has(p.position)) {
      slim[id] = {
        id,
        espnId: p.espn_id || null,
        name: p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim(),
        pos: p.position,
        team: p.team || 'FA',
        injury: p.injury_status || 'Healthy',
        depth: p.depth_chart_order ? `#${p.depth_chart_order}` : '',
        exp: typeof p.years_exp === 'number' ? (p.years_exp === 0 ? 'Rookie' : `Yr ${p.years_exp + 1}`) : '',
      };
    }
  }
  const now = Date.now();
  localStorage.setItem('ff_players_v3_map', JSON.stringify(slim));
  localStorage.setItem('ff_players_v3_ts', String(now));
  cachedPlayersMap = slim;
  if (dbStatus) dbStatus.textContent = `NFL DB updated ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return slim;
}

document.getElementById('refreshDbBtn').addEventListener('click', () => {
  weeklyStatsCache = {};
  getPlayersMap(true);
});

// --- SLEEPER WEEKLY BOX SCORES + FANTASY POINTS ENGINE (NO CORS FAILURES) ---

const inspectorCard = document.getElementById('inspectorCard');
const inspectorTitle = document.getElementById('inspectorTitle');
const inspectorBody = document.getElementById('inspectorBody');
document.getElementById('closeInspectorBtn').addEventListener('click', () => inspectorCard.classList.add('hidden'));

// Fetch a single NFL week's stats from Sleeper (cached in memory per session)
async function getSleeperWeekStats(season, week) {
  const key = `${season}_${week}`;
  if (weeklyStatsCache[key]) return weeklyStatsCache[key];
  try {
    const res = await fetch(`https://api.sleeper.app/v1/stats/nfl/regular/${season}/${week}`);
    if (!res.ok) {
      weeklyStatsCache[key] = {};
      return {};
    }
    const data = await res.json();
    weeklyStatsCache[key] = data || {};
    return weeklyStatsCache[key];
  } catch (_) {
    weeklyStatsCache[key] = {};
    return {};
  }
}

// Compute exact fantasy points from Sleeper stat object under Full PPR / Half-PPR / Standard
function calcSleeperWeekPoints(s, format) {
  if (!s) return 0;
  // Use Sleeper's exact precomputed points when available, or compute cleanly from raw box score
  if (format === 'PPR' && typeof s.pts_ppr === 'number') return Math.round(s.pts_ppr * 10) / 10;
  if (format === 'Half-PPR' && typeof s.pts_half_ppr === 'number') return Math.round(s.pts_half_ppr * 10) / 10;
  if (format === 'Standard' && typeof s.pts_std === 'number') return Math.round(s.pts_std * 10) / 10;

  const recMult = format === 'PPR' ? 1.0 : format === 'Half-PPR' ? 0.5 : 0.0;
  const pts =
    (s.pass_yd || 0) * 0.04 +
    (s.pass_td || 0) * 4 -
    (s.pass_int || 0) * 2 +
    (s.rush_yd || 0) * 0.1 +
    (s.rush_td || 0) * 6 +
    (s.rec || 0) * recMult +
    (s.rec_yd || 0) * 0.1 +
    (s.rec_td || 0) * 6 -
    (s.fum_lost || 0) * 2 +
    (s.fgm || 0) * 3 +
    (s.xpm || 0) * 1;
  return Math.round(pts * 10) / 10;
}

// Format readable weekly box-score summary string
function formatSleeperStatLine(s, pos) {
  if (!s) return 'DNP / Bye';
  const parts = [];
  if (pos === 'QB' || s.pass_att) {
    if (s.pass_cmp || s.pass_att) parts.push(`${s.pass_cmp || 0}/${s.pass_att || 0} CMP`);
    if (s.pass_yd) parts.push(`${s.pass_yd} PASS YDS`);
    if (s.pass_td) parts.push(`${s.pass_td} PASS TD`);
    if (s.pass_int) parts.push(`${s.pass_int} INT`);
  }
  if (s.rush_att || s.rush_yd || s.rush_td) {
    parts.push(`${s.rush_att || 0} CAR, ${s.rush_yd || 0} RUSH YDS${s.rush_td ? `, ${s.rush_td} TD` : ''}`);
  }
  if (s.rec || s.rec_tgt || s.rec_yd || s.rec_td) {
    parts.push(`${s.rec || 0}/${s.rec_tgt || s.rec || 0} REC, ${s.rec_yd || 0} REC YDS${s.rec_td ? `, ${s.rec_td} TD` : ''}`);
  }
  if (pos === 'K' || s.fgm || s.xpm) {
    parts.push(`${s.fgm || 0}/${s.fga || s.fgm || 0} FG, ${s.xpm || 0}/${s.xpa || s.xpm || 0} XP`);
  }
  if (pos === 'DEF') {
    if (s.sack) parts.push(`${s.sack} SACK`);
    if (s.int) parts.push(`${s.int} INT`);
    if (s.fum_rec) parts.push(`${s.fum_rec} FR`);
    if (s.def_td) parts.push(`${s.def_td} TD`);
    if (typeof s.pts_allow === 'number') parts.push(`${s.pts_allow} PA`);
  }
  if (s.fum_lost) parts.push(`${s.fum_lost} FUM`);
  return parts.length > 0 ? parts.join(' · ') : 'Active (0 touches)';
}

async function inspectPlayer(playerObj) {
  lastInspectedPlayer = playerObj;
  const currentFormat = scoringSelect.value || 'PPR';
  inspectorCard.classList.remove('hidden');
  inspectorTitle.textContent = `${playerObj.name} · ${playerObj.pos} (${playerObj.team})`;
  inspectorBody.innerHTML = `<span class="muted-note">Loading ${activeSeason} week-by-week box scores &amp; ${currentFormat} fantasy points...</span>`;
  inspectorCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  // Resolve Sleeper player ID if missing
  let playerId = playerObj.id;
  if (!playerId) {
    const found = Object.values(cachedPlayersMap).find(
      (p) => p.name.toLowerCase() === playerObj.name.toLowerCase()
    );
    if (found) {
      playerId = found.id;
      playerObj = { ...found, ...playerObj, id: found.id };
    }
  }

  const trendMatch = cachedTrending.find((t) => t.name.toLowerCase() === playerObj.name.toLowerCase());
  const addVelocity = trendMatch ? `+${trendMatch.count.toLocaleString()} (24h)` : 'Standard';

  const maxWeek = Math.min(18, Math.max(1, currentNflWeek));
  const weekNumbers = Array.from({ length: maxWeek }, (_, i) => i + 1);

  // Fetch all regular-season weeks in parallel from Sleeper
  const allWeeksData = await Promise.all(
    weekNumbers.map((wk) => getSleeperWeekStats(activeSeason, wk))
  );

  let seasonTotalPts = 0;
  let gamesPlayed = 0;
  const weekRows = [];

  allWeeksData.forEach((weekMap, idx) => {
    const wk = idx + 1;
    const statObj = playerId ? weekMap[playerId] : null;
    if (!statObj) return;

    // Check if player actually suited up / recorded a stat line
    const played =
      (statObj.gp && statObj.gp > 0) ||
      (statObj.gms_active && statObj.gms_active > 0) ||
      Object.keys(statObj).length > 0;

    if (!played) return;

    const fpts = calcSleeperWeekPoints(statObj, currentFormat);
    const lineSummary = formatSleeperStatLine(statObj, playerObj.pos);
    seasonTotalPts += fpts;
    gamesPlayed++;

    weekRows.push(
      `<tr>` +
      `<td><strong>Week ${wk}</strong></td>` +
      `<td class="fpts-cell">${fpts.toFixed(1)}</td>` +
      `<td>${lineSummary}</td>` +
      `</tr>`
    );
  });

  const ppg = gamesPlayed > 0 ? (seasonTotalPts / gamesPlayed).toFixed(1) : '0.0';
  const gamelogHtml =
    weekRows.length > 0
      ? `<div class="gamelog-wrap">` +
        `<table class="gamelog-table">` +
        `<thead><tr><th>Week</th><th>${currentFormat} Pts</th><th>Weekly Box Score Breakdown</th></tr></thead>` +
        `<tbody>${weekRows.join('')}</tbody>` +
        `</table></div>`
      : `<p class="muted-note" style="margin-top: 10px;">0 regular-season game stats recorded yet for ${playerObj.name} in ${activeSeason} (${playerObj.team} · ${playerObj.injury}).</p>`;

  inspectorBody.innerHTML =
    `<div class="row-between" style="margin-bottom: 8px;">` +
    `<small class="muted-note">Synced with League Rules (click format to recalculate every week):</small>` +
    `<div class="platform-switch">` +
    `  <button type="button" class="plat-btn${currentFormat === 'PPR' ? ' active' : ''}" data-fmt="PPR">Full PPR</button>` +
    `  <button type="button" class="plat-btn${currentFormat === 'Half-PPR' ? ' active' : ''}" data-fmt="Half-PPR">Half-PPR</button>` +
    `  <button type="button" class="plat-btn${currentFormat === 'Standard' ? ' active' : ''}" data-fmt="Standard">Standard</button>` +
    `</div>` +
    `</div>` +
    `<div class="inspector-grid">` +
    `<div class="stat-pill"><span class="stat-label">${activeSeason} Total (${currentFormat})</span><span class="stat-val" style="color:#22c55e;">${seasonTotalPts.toFixed(1)} pts</span></div>` +
    `<div class="stat-pill"><span class="stat-label">Points Per Game</span><span class="stat-val">${ppg} PPG (${gamesPlayed} GP)</span></div>` +
    `<div class="stat-pill"><span class="stat-label">Team &amp; Health</span><span class="stat-val">${playerObj.team} · ${playerObj.injury}</span></div>` +
    `<div class="stat-pill"><span class="stat-label">Waiver Velocity</span><span class="stat-val">${addVelocity}</span></div>` +
    `</div>` +
    gamelogHtml;

  inspectorBody.querySelectorAll('[data-fmt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      scoringSelect.value = btn.dataset.fmt;
      localStorage.setItem('ff_scoring', btn.dataset.fmt);
      inspectPlayer(playerObj);
    });
  });
}

async function inspectNflTeam(teamMeta) {
  inspectorCard.classList.remove('hidden');
  inspectorTitle.textContent = `${teamMeta.name} (${teamMeta.abbr}) · Live NFL Overview`;
  inspectorBody.innerHTML = `<span class="muted-note">Fetching ${teamMeta.name} live record &amp; depth chart...</span>`;
  inspectorCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  let recordText = 'N/A';
  let nextEvent = 'Check schedule';
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${teamMeta.id}`);
    if (res.ok) {
      const data = await res.json();
      const t = data.team || {};
      recordText = t.record?.items?.[0]?.summary || 'N/A';
      nextEvent = t.nextEvent?.[0]?.shortName || 'No upcoming game listed';
    }
  } catch (_) {}

  const keySkillPlayers = Object.values(cachedPlayersMap)
    .filter((p) => p.team === teamMeta.abbr && ['QB', 'RB', 'WR', 'TE'].includes(p.pos))
    .slice(0, 8)
    .map((p) => `${p.pos} ${p.name}${p.injury !== 'Healthy' ? ` (${p.injury})` : ''}`)
    .join(' · ');

  inspectorBody.innerHTML =
    `<div class="inspector-grid">` +
    `<div class="stat-pill"><span class="stat-label">${activeSeason} Record</span><span class="stat-val">${recordText}</span></div>` +
    `<div class="stat-pill"><span class="stat-label">Next Matchup</span><span class="stat-val">${nextEvent}</span></div>` +
    `</div>` +
    `<p class="muted-note" style="margin-top: 10px;"><strong>Active Skill Roster:</strong> ${keySkillPlayers || 'Syncing roster...'}</p>`;
}

// Make player names and NFL team names inside headlines clickable
function appendInteractiveHeadline(container, text) {
  const entities = [];
  NFL_TEAMS.forEach((t) => entities.push({ label: t.name, type: 'team', data: t }));
  Object.values(cachedPlayersMap).forEach((p) => {
    if (p.name && p.name.length >= 6 && text.includes(p.name)) {
      entities.push({ label: p.name, type: 'player', data: p });
    }
  });

  if (entities.length === 0) {
    container.textContent = text;
    return;
  }

  entities.sort((a, b) => b.label.length - a.label.length);
  const escaped = entities.map((e) => e.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'g');
  const parts = text.split(regex);

  parts.forEach((part) => {
    const match = entities.find((e) => e.label === part);
    if (match) {
      const span = document.createElement('span');
      span.className = 'entity-link';
      span.title = `Click for ${match.label} weekly stats & fantasy points`;
      span.textContent = part;
      span.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (match.type === 'player') inspectPlayer(match.data);
        else inspectNflTeam(match.data);
      });
      container.appendChild(span);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  });
}

// Match verified NFL players mentioned in any text
function extractVerifiedPlayers(rawText) {
  if (Object.keys(cachedPlayersMap).length === 0) {
    const cachedData = localStorage.getItem('ff_players_v3_map');
    if (cachedData) cachedPlayersMap = JSON.parse(cachedData);
  }
  const lower = (rawText || '').toLowerCase();
  const matches = [];
  const seen = new Set();

  for (const p of Object.values(cachedPlayersMap)) {
    if (!p.name || p.name.length < 5) continue;
    if (lower.includes(p.name.toLowerCase()) && !seen.has(p.name)) {
      seen.add(p.name);
      matches.push({
        name: p.name,
        pos: p.pos,
        team: p.team,
        status: p.injury,
        exp: p.exp,
      });
      if (matches.length >= 220) break;
    }
  }
  return matches;
}

// Clean Player-Only Fact-Check Scanner
function verifyAiResponseNames(aiText) {
  if (Object.keys(cachedPlayersMap).length === 0) return null;
  const stripNameSuffix = (n) => String(n || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/\s+/g, ' ').trim();
  const knownLower = new Set();
  Object.values(cachedPlayersMap).forEach((p) => {
    const low = p.name.toLowerCase();
    knownLower.add(low);
    knownLower.add(stripNameSuffix(low));
  });
  const proseOnly = aiText.replace(/\*\*[^*\n]+\*\*/g, ' ');

  const stopFirstWords = new Set([
    'While', 'Although', 'However', 'Despite', 'Because', 'Since', 'Without', 'Before', 'After', 'During', 'Once', 'When', 'Where', 'Until', 'Unless', 'Whether', 'Either', 'Neither', 'Both', 'Each', 'Every', 'Another', 'Other', 'Still', 'Only', 'Just', 'Even', 'Rather', 'Yet', 'Though',
    'With', 'For', 'The', 'This', 'That', 'Assuming', 'Drafting', 'Picking', 'Targeting',
    'Overall', 'Roster', 'Positional', 'Immediate', 'Clarifying', 'Injured', 'Super',
    'Pro', 'League', 'Running', 'Wide', 'Tight', 'Quarterback', 'Waiver', 'Red', 'Free', 'Verified', 'Active', 'Healthy', 'Injured', 'Agent', 'Player', 'Players', 'Flex', 'Bench', 'Starters', 'Round', 'Week', 'Standard', 'Evaluation', 'Rationale', 'Grade', 'User', 'Confirmed', 'Questionable', 'Doubtful',
    'Fantasy', 'Film', 'Steady', 'Pre', 'Season', 'Based', 'Given', 'Once', 'Before',
    'After', 'However', 'Address', 'Secure', 'Thank', 'Thanks', 'Your', 'My',
  ]);

  const regex = /\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}(?:\s+(?:Jr\.|Sr\.|II|III))?)\b/g;
  const unverified = new Set();
  let match;
  while ((match = regex.exec(proseOnly)) !== null) {
    const candidate = match[1].trim();
    const firstWord = candidate.split(/\s+/)[0];
    if (stopFirstWords.has(firstWord)) continue;
    const normalized = candidate.replace(/\s+(Jr\.|Sr\.|II|III)$/i, '').toLowerCase();
    if (!knownLower.has(candidate.toLowerCase()) && !knownLower.has(normalized)) {
      unverified.add(candidate);
    }
  }
  return Array.from(unverified);
}

// Downscale + grayscale-enhance PNG in browser canvas
async function preprocessImageForOCR(file) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 2400;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.filter = 'grayscale(100%) contrast(140%)';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({
        previewUrl: img.src,
        ocrCanvas: canvas,
        width: canvas.width,
        height: canvas.height,
      });
    };
    img.src = URL.createObjectURL(file);
  });
}

function extractSpatialBoardData(tesseractData, imgWidth, myTeamName, teamCount) {
  const words = [];
  const smudgedFragments = [];

  (tesseractData.blocks || []).forEach((b) =>
    (b.paragraphs || []).forEach((p) =>
      (p.lines || []).forEach((l) => {
        const lineText = (l.text || '').trim();
        const lineConf = typeof l.confidence === 'number' ? l.confidence : 100;
        if (lineText.length >= 3 && lineConf < 68) {
          smudgedFragments.push(`"${lineText}" (OCR confidence: ${Math.round(lineConf)}%)`);
        }
        (l.words || []).forEach((w) => {
          if (w.text && w.bbox) {
            words.push({
              text: w.text.trim(),
              conf: w.confidence ?? 100,
              x0: w.bbox.x0,
              x1: w.bbox.x1,
              y0: w.bbox.y0,
              y1: w.bbox.y1,
              cx: (w.bbox.x0 + w.bbox.x1) / 2,
              cy: (w.bbox.y0 + w.bbox.y1) / 2,
            });
          }
        });
      })
    )
  );

  const teamTokens = myTeamName
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !['the', 'team', 'of', 'fc'].includes(t));

  let columnDetected = false;
  let colMinX = 0;
  let colMaxX = 0;

  if (words.length > 0 && teamTokens.length > 0) {
    const headerHits = words.filter(
      (w) =>
        w.cy < imgWidth * 0.25 &&
        teamTokens.some((tok) => w.text.toLowerCase().includes(tok))
    );

    if (headerHits.length > 0) {
      const avgCenterX = headerHits.reduce((acc, w) => acc + w.cx, 0) / headerHits.length;
      const estimatedColWidth = imgWidth / Math.max(8, teamCount);
      colMinX = avgCenterX - estimatedColWidth * 0.62;
      colMaxX = avgCenterX + estimatedColWidth * 0.62;
      columnDetected = true;
    }
  }

  const sortAndGroupLines = (wordList) => {
    const sorted = [...wordList].sort((a, b) => a.cy - b.cy || a.cx - b.cx);
    const rows = [];
    for (const w of sorted) {
      const lastRow = rows[rows.length - 1];
      if (lastRow && Math.abs(lastRow.cy - w.cy) <= 14) {
        lastRow.words.push(w);
      } else {
        rows.push({ cy: w.cy, words: [w] });
      }
    }
    return rows.map((r) =>
      r.words
        .sort((a, b) => a.cx - b.cx)
        .map((w) => w.text)
        .join(' ')
    );
  };

  if (columnDetected) {
    const myColWords = words.filter((w) => w.cx >= colMinX && w.cx <= colMaxX);
    const otherColWords = words.filter((w) => w.cx < colMinX || w.cx > colMaxX);
    const myLowConfWords = myColWords.filter((w) => w.conf < 68).map((w) => w.text);

    return {
      columnDetected: true,
      myColumnText: sortAndGroupLines(myColWords).join('\n'),
      otherColumnsText: sortAndGroupLines(otherColWords).join('\n'),
      smudgedCells: myLowConfWords.length ? myLowConfWords : smudgedFragments.slice(0, 12),
    };
  }

  return {
    columnDetected: false,
    myColumnText: '',
    otherColumnsText: tesseractData.text || '',
    smudgedCells: smudgedFragments.slice(0, 12),
  };
}

function buildDynamicDraftJSON({ rawFullText, myColumnText, otherColumnsText, sourceLabel, columnDetected, smudgedCells = [] }) {
  const myTeamName = teamNameInput.value.trim() || 'My Team';
  const leagueSize = Number(document.getElementById('teamCountSelect').value);
  const scoring = scoringSelect.value;

  const autoDetectedMyRoster = extractVerifiedPlayers(myColumnText);
  const manualOverrideRoster = extractVerifiedPlayers(myConfirmedPicks.value);

  const myRosterMap = new Map();
  [...autoDetectedMyRoster, ...manualOverrideRoster].forEach((p) => myRosterMap.set(p.name, p));
  const finalMyRoster = Array.from(myRosterMap.values());

  const allBoardPlayers = extractVerifiedPlayers(`${rawFullText}\n${otherColumnsText}`);
  const rivalPool = allBoardPlayers.filter((p) => !myRosterMap.has(p.name));

  const unmatchedColumnLines = (myColumnText || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3 && extractVerifiedPlayers(l).length === 0 && !l.toLowerCase().includes(myTeamName.toLowerCase()));

  const allUncertain = Array.from(new Set([...smudgedCells, ...unmatchedColumnLines])).slice(0, 15);

  return JSON.stringify(
    {
      season: activeSeason,
      source: sourceLabel,
      platform: activePlatform,
      leagueSize,
      scoring,
      spatialColumnMatched: columnDetected,
      myTeam: {
        teamName: myTeamName,
        verifiedRosterCount: finalMyRoster.length,
        autoExtractedRoster: finalMyRoster,
        smudgedOrUnverifiedCells: allUncertain,
      },
      otherTeamsDraftedPool: rivalPool,
    },
    null,
    2
  );
}

function buildLiveNflContext(textToScan) {
  const verified = extractVerifiedPlayers(`${textToScan} ${myConfirmedPicks.value} ${rosterInput.value}`);
  const rules = customRulesInput.value.trim();
  const confirmed = myConfirmedPicks.value.trim();
  const myTeam = teamNameInput.value.trim() || 'My Team';
  const format = `${document.getElementById('teamCountSelect').value}-Team ${scoringSelect.value} (${activePlatform})`;

  return (
    `=== LEAGUE & TEAM IDENTITY (${activeSeason} NFL SEASON) ===\n` +
    `User Team Name: "${myTeam}" | Format: ${format}\n` +
    `Commissioner Rules: ${rules || 'Standard rules'}\n` +
    (confirmed ? `User Clarifications / Confirmed Picks: ${confirmed}\n` : '') +
    `=== LIVE ${activeSeason} NFL VERIFIED DATABASE (${new Date().toLocaleDateString()}) ===\n` +
    (verified.length
      ? `Verified Active Players: ${verified.slice(0, 90).map((p) => `${p.name} (${p.pos}, ${p.team}, ${p.status})`).join('; ')}\n`
      : '') +
    `STRICT INTERVIEW & ANTI-HALLUCINATION RULES:\n` +
    `1. If spatialColumnMatched is true and smudgedOrUnverifiedCells is empty, the draft board is 100% VERIFIED official data—DO NOT ask clarifying questions, DO NOT question "FA" team tags, and proceed directly to grading.\n` +
    `2. Grade "${myTeam}" strictly on players in myTeam.autoExtractedRoster (and User Clarifications). Treat otherTeamsDraftedPool as rival teams.\n` +
    `3. NEVER invent, recommend, or name any player not listed in Verified Active Players above.`
  );
}

// Fetch live wire
async function loadWire() {
  const status = document.getElementById('wireStatus');
  status.textContent = 'Syncing...';
  try {
    const [playersMap, newsRes, trendRes] = await Promise.all([
      getPlayersMap(false),
      fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=35'),
      fetch('https://api.sleeper.app/v1/players/nfl/trending/add?lookback_hours=24&limit=18'),
    ]);

    const newsJson = await newsRes.json();
    const trendJson = await trendRes.json();

    cachedArticles = newsJson.articles || [];
    cachedTrending = (Array.isArray(trendJson) ? trendJson : []).map((t) => {
      const p = playersMap[t.player_id] || { id: t.player_id, name: `Player #${t.player_id}`, pos: '?', team: 'NFL', injury: 'Unknown' };
      return { ...p, id: t.player_id, count: t.count };
    });

    renderWire();
    status.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    status.textContent = 'Sync failed: ' + err.message;
  }
}

function renderWire() {
  const terms = getWatchTerms();
  const onlyMatches = filterToggle.checked && terms.length > 0;
  let totalMatches = 0;

  const trendEl = document.getElementById('trendingList');
  trendEl.innerHTML = '';
  const visibleTrends = cachedTrending.filter((p) => {
    const hay = `${p.name} ${p.team} ${p.pos}`.toLowerCase();
    const isMatch = terms.some((t) => hay.includes(t));
    if (isMatch) totalMatches++;
    return !onlyMatches || isMatch;
  });

  if (visibleTrends.length === 0) {
    trendEl.textContent = 'No trending waiver adds match your watchlist right now.';
  } else {
    visibleTrends.forEach((p) => {
      const hay = `${p.name} ${p.team} ${p.pos}`.toLowerCase();
      const isMatch = terms.some((t) => hay.includes(t));
      const chip = document.createElement('div');
      chip.className = `chip${isMatch ? ' match' : ''}`;
      chip.title = `Click to view ${p.name} weekly game logs & ${scoringSelect.value} points`;
      chip.innerHTML = `<span>${p.pos}</span> `;
      chip.appendChild(document.createTextNode(`${p.name} (${p.team}) · +${p.count.toLocaleString()}`));
      chip.addEventListener('click', () => inspectPlayer(p));
      trendEl.appendChild(chip);
    });
  }

  const newsEl = document.getElementById('newsList');
  newsEl.innerHTML = '';
  const visibleNews = cachedArticles.filter((a) => {
    const hay = `${a.headline || ''} ${a.description || ''}`.toLowerCase();
    const isMatch = terms.some((t) => hay.includes(t));
    if (isMatch) totalMatches++;
    return !onlyMatches || isMatch;
  });

  if (visibleNews.length === 0) {
    newsEl.textContent = 'No recent ESPN headlines mention those players right now.';
  } else {
    visibleNews.forEach((a) => {
      const hay = `${a.headline || ''} ${a.description || ''}`.toLowerCase();
      const isMatch = terms.some((t) => hay.includes(t));

      const item = document.createElement('div');
      item.className = `news-item${isMatch ? ' match' : ''}`;

      const h3 = document.createElement('h3');
      appendInteractiveHeadline(h3, a.headline || '');

      const p = document.createElement('p');
      appendInteractiveHeadline(p, a.description || '');

      const btn = document.createElement('button');
      btn.className = 'btn-secondary';
      btn.textContent = 'AI Fantasy Impact';

      const resultBox = document.createElement('div');
      resultBox.className = 'ai-box hidden';

      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Streaming...';
        resultBox.classList.remove('hidden');
        resultBox.textContent = `Checking ${activePlatform} impact...`;
        try {
          const liveContext = buildLiveNflContext(`${a.headline} ${a.description || ''}`);
          await streamOllamaChat(
            [
              {
                role: 'system',
                content:
                  `You are Fantasy Fan (${activePlatform} ${activeSeason} co-pilot). Give read-only advice (user decides). ` +
                  `Output 3 tight bullets: 1) Impact under League Rules, 2) Actionable Move (Add/Drop/Hold/Start/Sit + handcuff), 3) Roster Fit.`,
              },
              {
                role: 'user',
                content: `${liveContext}\n\nHeadline: ${a.headline}\nDetails: ${a.description || ''}\nUser Roster: ${rosterInput.value || 'Not provided'}`,
              },
            ],
            (liveText) => { resultBox.textContent = liveText; }
          );
        } catch (err) {
          resultBox.textContent = `Error: ${err.message}`;
        } finally {
          btn.disabled = false;
          btn.textContent = 'Re-Analyze';
        }
      });

      item.append(h3, p, btn, resultBox);
      newsEl.appendChild(item);
    });
  }

  document.getElementById('matchSummary').textContent = terms.length
    ? `${totalMatches} live match(es) found across Trending Adds & ESPN News.`
    : '';
}

document.getElementById('refreshBtn').addEventListener('click', loadWire);

// --- TAB 2: SPATIAL PNG/PDF PARSER + INTERVIEW-FIRST FILM ROOM CHAT ---

const boardFileInput = document.getElementById('boardFileInput');
const fileStatus = document.getElementById('fileStatus');
const imagePreviewWrap = document.getElementById('imagePreviewWrap');
const imagePreview = document.getElementById('imagePreview');
const filmChatThread = document.getElementById('filmChatThread');
const stopStreamBtn = document.getElementById('stopStreamBtn');

function appendChatBubble(role, initialText) {
  const bubble = document.createElement('div');
  bubble.className = `chat-msg ${role}`;

  const label = document.createElement('span');
  label.className = 'chat-role';
  label.textContent = role === 'user' ? 'You' : `Fantasy Fan Film Room · ${teamNameInput.value.trim() || 'My Team'}`;

  const body = document.createElement('div');
  body.textContent = initialText;

  const badge = document.createElement('div');
  badge.className = 'muted-note hidden';
  badge.style.marginTop = '8px';

  bubble.append(label, body, badge);
  filmChatThread.appendChild(bubble);
  filmChatThread.scrollTop = filmChatThread.scrollHeight;
  return { body, badge };
}

function attachVerificationBadge(badgeEl, aiText, isFollowupResolution = false) {
  const flagged = verifyAiResponseNames(aiText);
  if (!flagged) return;

  if (isFollowupResolution && flagged.length === 0) {
    document.querySelectorAll('.chat-msg .muted-note').forEach((el) => el.classList.add('hidden'));
  }

  badgeEl.classList.remove('hidden');
  if (flagged.length === 0) {
    badgeEl.style.color = '#22c55e';
    badgeEl.textContent = isFollowupResolution
      ? `✓ Clarifications Applied & Verified (${activeSeason} Sleeper DB)`
      : `✓ Live Sleeper DB Check (${activeSeason}): All player names verified active.`;
  } else {
    badgeEl.style.color = '#f59e0b';
    badgeEl.textContent = `⚠ Fact-Check Warning: Unverified player name(s) detected: ${flagged.join(', ')}`;
  }
}

stopStreamBtn.addEventListener('click', () => {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
});

document.getElementById('clearFileBtn').addEventListener('click', () => {
  boardFileInput.value = '';
  imagePreviewWrap.classList.add('hidden');
  fileStatus.textContent = '';
});

document.getElementById('resetChatBtn').addEventListener('click', () => {
  if (activeAbortController) activeAbortController.abort();
    // Pre-group verified roster by position + attach W1-W{N} logs & 2H breakouts in Retrospective mode
  let groundedPrompt = userContent;
  let systemPersonaOverride = null;
  window.__ffRivalPool = [];
  try {
    const parsedBoard = JSON.parse(document.getElementById('draftInput')?.value || '{}');
    const roster = parsedBoard?.myTeam?.autoExtractedRoster || [];
    const rivals = parsedBoard?.otherTeamsDraftedPool || [];
    window.__ffRivalPool = Array.isArray(rivals) ? rivals : [];

    if (parsedBoard?.spatialColumnMatched && roster.length > 0) {
      const lensVal = (document.getElementById('lensSelect')?.value || '').toLowerCase();
      const isRetro = lensVal === 'retrospective' || /retro|end|mid|season/.test(lensVal);
      const platformName = localStorage.getItem('ff_platform') || (typeof activePlatform !== 'undefined' ? activePlatform : 'ESPN');
      const seasonYr = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : (parsedBoard.season || '2026');
      const scoringFmt = parsedBoard.scoring || (document.getElementById('scoringSelect')?.value || 'PPR');

      const normName = (n) => String(n || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
      const findSleeperId = (name, pos, team) => {
        if (pos === 'D/ST' || pos === 'DEF' || /d\/st/i.test(String(name || ''))) {
          return String(team || '').toUpperCase() || null;
        }
        if (typeof cachedPlayersMap !== 'object' || !cachedPlayersMap) return null;
        const low = String(name || '').trim().toLowerCase();
        const clean = normName(name);
        const all = Object.values(cachedPlayersMap);
        const exact = all.find(p => (p.name || '').trim().toLowerCase() === low);
        if (exact) return exact.id;
        const fuzzy = all.find(p => normName(p.name) === clean);
        return fuzzy ? fuzzy.id : null;
      };

      const scoreWeekMini = (s, pos) => {
        if (!s) return null;
        const upPos = String(pos || '').toUpperCase();
        if (upPos === 'D/ST' || upPos === 'DEF') {
          const hasDst = s.pts_allow != null || s.yds_allow != null || s.sack != null || s.gp === 1;
          if (!hasDst) return null;
          let pts = 0;
          const pa = Number(s.pts_allow ?? 21);
          const ya = Number(s.yds_allow ?? 320);
          if (platformName === 'Sleeper') {
            pts += pa === 0 ? 10 : pa <= 6 ? 7 : pa <= 13 ? 4 : pa <= 20 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : -4;
          } else {
            pts += pa === 0 ? 5 : pa <= 6 ? 4 : pa <= 13 ? 3 : pa <= 17 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : pa <= 45 ? -3 : -5;
            pts += ya < 100 ? 5 : ya < 200 ? 3 : ya < 300 ? 2 : ya < 350 ? 0 : ya < 400 ? -1 : ya < 450 ? -3 : ya < 500 ? -5 : ya < 550 ? -6 : -7;
          }
          pts += Number(s.sack || 0) * 1;
          pts += Number(s.int || 0) * 2;
          pts += Number(s.fum_rec || 0) * 2;
          pts += Number(s.safe || 0) * 2;
          pts += Number(s.blk_kick || 0) * 2;
          const tdCount = Math.max(Number(s.def_td || 0) + Number(s.st_td || 0), Number(s.def_st_td || 0));
          pts += tdCount * 6;
          return Number(pts.toFixed(1));
        }
        const played = s.gp === 1 || s.gms_active === 1 || s.pass_att || s.rush_att || s.rec_tgt || s.fgm || s.xpm || s.fgmiss || s.xpmiss;
        if (!played) return null;
        if (upPos === 'K') {
          let pts = 0;
          if (s.fgm_50_59 != null || s.fgm_60p != null) {
            pts += Number(s.fgm_0_19 || 0) * 3 + Number(s.fgm_20_29 || 0) * 3 + Number(s.fgm_30_39 || 0) * 3;
            pts += Number(s.fgm_40_49 || 0) * 4 + Number(s.fgm_50_59 || 0) * 5;
            pts += Number(s.fgm_60p || 0) * (platformName === 'Sleeper' ? 5 : 6);
          } else {
            pts += Number(s.fgm_0_19 || 0) * 3 + Number(s.fgm_20_29 || 0) * 3 + Number(s.fgm_30_39 || 0) * 3;
            pts += Number(s.fgm_40_49 || 0) * 4 + Number(s.fgm_50p || 0) * 5;
          }
          pts += Number(s.fgmiss || 0) * -1 + Number(s.xpm || 0) * 1 + Number(s.xpmiss || 0) * -1;
          return Number(pts.toFixed(1));
        }
        const recMult = scoringFmt === 'PPR' ? 1 : (scoringFmt === 'Half-PPR' ? 0.5 : 0);
        const intPen = platformName === 'Sleeper' ? -1 : -2;
        return Number((
          Number(s.pass_yd || 0) * 0.04 + Number(s.pass_td || 0) * 4 + Number(s.pass_int || 0) * intPen + Number(s.pass_2pt || 0) * 2 +
          Number(s.rush_yd || 0) * 0.1 + Number(s.rush_td || 0) * 6 + Number(s.rush_2pt || 0) * 2 +
          Number(s.rec || 0) * recMult + Number(s.rec_yd || 0) * 0.1 + Number(s.rec_td || 0) * 6 + Number(s.rec_2pt || 0) * 2 +
          Number(s.fum_lost || 0) * -2
        ).toFixed(1));
      };

      // Fetch weekly Sleeper stats once for Retrospective mode (cached in memory across runs)
      let weeklyByWk = {};
      let latestPlayedWk = 0;
      if (isRetro && typeof getSleeperWeekStats === 'function') {
        const tasks = [];
        for (let wk = 1; wk <= 18; wk++) {
          tasks.push(
            getSleeperWeekStats(seasonYr, wk)
              .then(data => {
                if (!data) return;
                const keys = Object.keys(data);
                if (keys.length < 50) return;
                const hasRealGames = keys.some(k => Number(data[k]?.pass_yd || 0) > 100 || Number(data[k]?.rush_yd || 0) > 40);
                if (hasRealGames) {
                  weeklyByWk[wk] = data;
                  if (wk > latestPlayedWk) latestPlayedWk = wk;
                }
              })
              .catch(() => {})
          );
        }
        await Promise.all(tasks);
      }

      const splitWk = Math.max(1, Math.floor(latestPlayedWk / 2));
      const myDraftedIds = new Set();

      const buildWeeklyLog = (p) => {
        if (!isRetro || latestPlayedWk === 0) return '';
        const upPos = (p.pos || '').toUpperCase();
        const pid = findSleeperId(p.name, upPos, p.team);
        if (!pid) return ' [No weekly stats matched]';
        myDraftedIds.add(pid);

        const wkParts = [];
        const vals = [];
        let dnpCount = 0;
        let sum1 = 0, gp1 = 0, sum2 = 0, gp2 = 0;
        for (let wk = 1; wk <= latestPlayedWk; wk++) {
          const val = weeklyByWk[wk] ? scoreWeekMini(weeklyByWk[wk][pid], upPos) : null;
          if (val == null) {
            wkParts.push(`W${wk}:DNP`);
            dnpCount++;
          } else {
            wkParts.push(`W${wk}:${val.toFixed(1)}`);
            vals.push(val);
            if (wk <= splitWk) { sum1 += val; gp1++; } else { sum2 += val; gp2++; }
          }
        }
        const total = vals.reduce((a, b) => a + b, 0);
        const ppg = vals.length ? (total / vals.length) : 0;
        const hi = vals.length ? Math.max(...vals) : 0;
        const lo = vals.length ? Math.min(...vals) : 0;
        const h1 = gp1 ? (sum1 / gp1).toFixed(1) : '0.0';
        const h2 = gp2 ? (sum2 / gp2).toFixed(1) : '0.0';
        return ` | ${vals.length}/${latestPlayedWk} GP (${dnpCount} DNP/bye) · Tot:${total.toFixed(1)} · PPG:${ppg.toFixed(1)} · Hi:${hi.toFixed(1)} Lo:${lo.toFixed(1)} · 1H→2H:${h1}→${h2} => [${wkParts.join(', ')}]`;
      };

      // Scan Sleeper for top 6 second-half emergent breakouts / backups (not on user's drafted roster)
      let breakoutLines = [];
      if (isRetro && latestPlayedWk >= 8 && typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
        const rivalLookup = new Map();
        window.__ffRivalPool.forEach(entry => {
          const s = typeof entry === 'string' ? entry : `${entry.pick} ${entry.name} (${entry.pos}, ${entry.team}) - ${entry.draftedBy || ''}`;
          const m = s.match(/^(\d+)\.\d+\s+(.+?)\s+\(/);
          if (m) rivalLookup.set(normName(m[2]), `Drafted Rd ${m[1]}`);
        });

        const candidates = [];
        for (const [pid, meta] of Object.entries(cachedPlayersMap)) {
          if (myDraftedIds.has(pid)) continue;
          const pos = String(meta?.pos || '').toUpperCase();
          if (!['QB', 'RB', 'WR', 'TE'].includes(pos)) continue;
          const rTag = rivalLookup.get(normName(meta.name));
          if (rTag && /^Drafted Rd [1-5]$/.test(rTag)) continue; // skip obvious early-round studs

          let sum1 = 0, gp1 = 0, sum2 = 0, gp2 = 0;
          for (let wk = 1; wk <= latestPlayedWk; wk++) {
            const val = weeklyByWk[wk] ? scoreWeekMini(weeklyByWk[wk][pid], pos) : null;
            if (val == null) continue;
            if (wk <= splitWk) { sum1 += val; gp1++; } else { sum2 += val; gp2++; }
          }
          if (gp2 < 3) continue;
          const avg1 = gp1 ? sum1 / gp1 : 0;
          const avg2 = sum2 / gp2;
          const minAvg2 = pos === 'QB' ? 17.0 : 11.5;
          const maxAvg1 = pos === 'QB' ? 11.0 : 7.5;
          const gain = avg2 - avg1;
          if (avg2 >= minAvg2 && (gp1 === 0 || avg1 <= maxAvg1) && gain >= 6.0) {
            candidates.push({
              name: meta.name,
              pos,
              team: meta.team || 'FA',
              gp1, gp2, avg1, avg2, gain,
              tag: rTag || 'Undrafted / Waiver'
            });
          }
        }
        candidates.sort((a, b) => b.gain - a.gain);
        const posCap = {};
        const picked = [];
        for (const c of candidates) {
          posCap[c.pos] = (posCap[c.pos] || 0) + 1;
          if (posCap[c.pos] > 2) continue;
          picked.push(c);
          if (picked.length >= 6) break;
        }
        breakoutLines = picked.map(c =>
          `- ${c.name} (${c.pos}, ${c.team}) — 1H: ${c.avg1.toFixed(1)} PPG (${c.gp1}g) → 2H: ${c.avg2.toFixed(1)} PPG (${c.gp2}g) [${c.tag}]`
        );
      }

      const order = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'D/ST', 'DEF', 'K'];
      const buckets = {};
      for (const p of roster) {
        const key = (p.pos || 'FLEX').toUpperCase();
        if (!buckets[key]) buckets[key] = [];
        const pickTag = p.pick ? ` (${p.pick})` : '';
        const teamTag = p.team ? `, ${p.team}` : '';
        buckets[key].push(`${p.name}${teamTag}${pickTag}${buildWeeklyLog(p)}`);
      }
      const lines = [];
      for (const posKey of order) {
        if (buckets[posKey]?.length) {
          const label = posKey === 'DEF' ? 'D/ST' : posKey;
          if (isRetro) {
            lines.push(`${label} (${buckets[posKey].length}):\n  - ` + buckets[posKey].join('\n  - '));
          } else {
            lines.push(`${label} (${buckets[posKey].length}): ${buckets[posKey].join(' | ')}`);
          }
        }
      }
      const myCount = roster.length;

      if (isRetro && latestPlayedWk > 0) {
        systemPersonaOverride =
          `You are a blunt, hindsight-driven Fantasy Football Post-Mortem Analyst (${platformName} ${seasonYr} ${scoringFmt}). ` +
          `Judge "${myTeam}" STRICTLY on the actual ${seasonYr} Weeks 1–${latestPlayedWk} weekly game logs, DNP missed games, boom-bust swings, and 1H→2H trends supplied by the user. ` +
          `ZERO nostalgia for big names or preseason ADP hype: NEVER praise an early-round pick (Rounds 1–3) as a "great value" or "fantastic return" if they missed multiple weeks (DNP) or delivered low/inconsistent PPG. ` +
          `ONLY treat players listed under YOUR EXACT DRAFTED ROSTER as owned/drafted by "${myTeam}" — never confuse emergent breakouts with drafted players. ` +
          `Since spatialColumnMatched is true and smudgedOrUnverifiedCells is empty, do NOT output a "Clarifying Questions" section. Keep under 550 words.`;

        groundedPrompt =
          `End-of-Season Retrospective (Weeks 1–${latestPlayedWk} ACTUAL ${platformName} ${scoringFmt} Stats) for "${myTeam}" (${myCount} drafted picks):\n\n` +
          `YOUR EXACT DRAFTED ROSTER & GAME-BY-GAME LOGS:\n` +
          lines.join('\n') + `\n\n` +
          (breakoutLines.length
            ? `TOP SECOND-HALF EMERGENT BACKUPS / BREAKOUTS (Weeks ${splitWk + 1}–${latestPlayedWk} vs 1–${splitWk}, NOT on your drafted list):\n` + breakoutLines.join('\n') + `\n\n`
            : '') +
          `Provide a blunt, data-backed post-mortem:\n` +
          `1. **Overall Retrospective Grade** (single letter grade + 2-sentence verdict based purely on real W1–W${latestPlayedWk} production)\n` +
          `2. **Biggest Draft Busts / Missed-Game Regrets** (call out early picks with low PPG, dud weeks, or multiple DNPs — cite actual week numbers)\n` +
          `3. **True Hits & Steady Anchors** (picks who actually returned strong or surging 1H→2H production)\n` +
          `4. **Boom-Bust Patterns & Positional Breakdown** (QB, RB, WR, TE, D/ST, K — mention weekly highs/lows and streaks)\n` +
          `5. **Missed Second-Half Emergent Targets** (reference 2–3 players from the Second-Half Emergent list above who could have saved weak spots)`;
      } else {
        systemPersonaOverride =
          `You are an optimistic, sharp Draft Room Strategist (${platformName} ${seasonYr} ${scoringFmt}). ` +
          `Evaluate "${myTeam}" purely from a Pre-Week 1 draft-day perspective: positional scarcity, ADP/round value, upside, and roster construction — NO mid-season hindsight. ` +
          `ONLY evaluate players listed under YOUR EXACT ROSTER — never invent players or borrow rivals. ` +
          `Since spatialColumnMatched is true and smudgedOrUnverifiedCells is empty, do NOT output a "Clarifying Questions" section. Keep under 450 words.`;

        groundedPrompt =
          `Official ${parsedBoard.leagueSize || 16}-Team ${scoringFmt} Draft Board for "${myTeam}" (${myCount} picks).\n` +
          `YOUR EXACT ROSTER (ONLY players you drafted — do NOT add anyone else):\n` +
          lines.join('\n') + `\n\n` +
          `Provide:\n` +
          `1. **Overall Grade** (single letter grade + 2-sentence draft-day summary)\n` +
          `2. **Best Value Picks** (2–3 picks from the list above)\n` +
          `3. **Biggest Concerns / Weaknesses** (2–3 honest points entering Week 1)\n` +
          `4. **Positional Breakdown** (QB, RB, WR, TE, D/ST, K — mention only players listed above)\n` +
          `5. **Top 2 Moves Entering Week 1** (early waiver/trade strategy, no invented players)`;
      }
    }
  } catch (err) {
    console.warn('Film Room prompt builder fallback:', err);
  }

  filmChatHistory = [];
  filmChatThread.innerHTML = '';
  document.getElementById('filmOutputCard').classList.add('hidden');
});

boardFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  await getPlayersMap(false);
  const myTeam = teamNameInput.value.trim();
  const teamCount = Number(document.getElementById('teamCountSelect').value);

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    imagePreviewWrap.classList.add('hidden');
    fileStatus.textContent = 'Parsing PDF into structured draft JSON...';
    try {
      const arrayBuf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
      let extracted = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        extracted += content.items.map((it) => it.str).join(' ') + '\n';
      }
      const myLines = myTeam
        ? extracted.split(/\r?\n/).filter((l) => l.toLowerCase().includes(myTeam.toLowerCase())).join('\n')
        : '';

      const compressedJson = buildDynamicDraftJSON({
        rawFullText: extracted,
        myColumnText: myLines,
        otherColumnsText: extracted,
        sourceLabel: `PDF (${pdf.numPages} pages): ${file.name}`,
        columnDetected: Boolean(myLines),
      });
      document.getElementById('draftInput').value = compressedJson;
      fileStatus.textContent = `Parsed ${pdf.numPages}-page PDF into structured JSON (${compressedJson.length} chars).`;
    } catch (err) {
      fileStatus.textContent = 'Could not read PDF: ' + err.message;
    }
  } else if (file.type.startsWith('image/')) {
    fileStatus.textContent = 'Running 2D spatial OCR & flagging smudged cells...';
    try {
      const { previewUrl, ocrCanvas, width } = await preprocessImageForOCR(file);
      imagePreview.src = previewUrl;
      imagePreviewWrap.classList.remove('hidden');

      if (!window.Tesseract) {
        throw new Error('OCR library still loading — wait 2 seconds and re-select the image.');
      }

      const result = await Tesseract.recognize(
        ocrCanvas,
        'eng',
        {
          logger: (m) => {
            if (m.status === 'recognizing text') {
              fileStatus.textContent = `Scanning draft board grid: ${Math.round((m.progress || 0) * 100)}%...`;
            }
          },
        },
        { blocks: true }
      );

      const spatial = extractSpatialBoardData(result.data, width, myTeam, teamCount);
      const compressedJson = buildDynamicDraftJSON({
        rawFullText: result.data.text || '',
        myColumnText: spatial.myColumnText,
        otherColumnsText: spatial.otherColumnsText,
        sourceLabel: `PNG Screenshot: ${file.name}`,
        columnDetected: spatial.columnDetected,
        smudgedCells: spatial.smudgedCells,
      });

      document.getElementById('draftInput').value = compressedJson;
      fileStatus.textContent = spatial.columnDetected
        ? `Matched "${myTeam}" column! Any smudged cells were flagged in JSON so the AI will ask you rather than guess.`
        : `Extracted board players & flagged uncertain cells. Enter your exact Team Name above if you want column isolation.`;
    } catch (err) {
      fileStatus.textContent = 'PNG parse note: ' + err.message;
    }
  }
});

// Dynamic Live Sample Generator
document.getElementById('loadSampleBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadSampleBtn');
  btn.disabled = true;
  btn.textContent = 'Building Live Sample...';
  try {
    await getPlayersMap(false);
    const teams = Number(document.getElementById('teamCountSelect').value);
    const myTeam = teamNameInput.value.trim() || 'Sample Squad';
    const pool = cachedTrending.length >= 12 ? cachedTrending : Object.values(cachedPlayersMap).slice(0, 20);

    const mySample = pool.slice(0, 6).map((p) => `${p.name} (${p.pos}, ${p.team})`);
    const rivalSample = pool.slice(6, 14).map((p) => `${p.name} (${p.pos}, ${p.team})`);

    document.getElementById('draftInput').value = JSON.stringify(
      {
        season: activeSeason,
        platform: activePlatform,
        leagueSize: teams,
        scoring: scoringSelect.value,
        spatialColumnMatched: true,
        myTeam: {
          teamName: myTeam,
          autoExtractedRoster: mySample,
          smudgedOrUnverifiedCells: [],
        },
        otherTeamsDraftedPool: rivalSample,
      },
      null,
      2
    );
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate Live Sample';
  }
});

document.getElementById('analyzeDraftBtn').addEventListener('click', async () => {
  const btn = document.getElementById('analyzeDraftBtn');
  const card = document.getElementById('filmOutputCard');
  const draftText = document.getElementById('draftInput').value.trim();
  const confirmedText = myConfirmedPicks.value.trim();
  const myTeam = teamNameInput.value.trim() || 'My Team';

  if (!draftText && !confirmedText) {
    card.classList.remove('hidden');
    filmChatThread.innerHTML = '';
    appendChatBubble('assistant', 'Attach a draft board screenshot/PDF or generate a live sample first.');
    return;
  }

  if (activeAbortController) activeAbortController.abort();
  activeAbortController = new AbortController();

  const lens = document.getElementById('lensSelect').value;
  const lensInstruction =
    lens === 'retrospective'
      ? `Perspective: ${activeSeason} IN-SEASON / END-OF-SEASON RETROSPECTIVE. Evaluate "${myTeam}" based on actual ${activeSeason} NFL performance, injury tags, and current teams.`
      : `Perspective: PRE-WEEK 1 / LIVE DRAFT GRADE (${activeSeason} Season). Evaluate roster balance, positional scarcity vs. the rest of the board, and top 2 immediate moves.`;

  btn.disabled = true;
  btn.textContent = 'Streaming...';
  stopStreamBtn.classList.remove('hidden');
  card.classList.remove('hidden');
  filmChatThread.innerHTML = '';

  const liveContext = buildLiveNflContext(`${draftText} ${confirmedText}`);
  const userContent =
    `${liveContext}\n\n` +
    (draftText ? `Structured Draft JSON:\n${draftText}\n\n` : '') +
    `Review "${myTeam}". If smudgedOrUnverifiedCells is empty and spatialColumnMatched is true, this is a verified official draft board—skip clarifying questions and immediately output my full grade and breakdown.`;
    // Pre-group verified roster by position + attach W1-W{N} logs & 2H breakouts in Retrospective mode
  let groundedPrompt = userContent;
  let systemPersonaOverride = null;
  window.__ffRivalPool = [];
  try {
    const parsedBoard = JSON.parse(document.getElementById('draftInput')?.value || '{}');
    const roster = parsedBoard?.myTeam?.autoExtractedRoster || [];
    const rivals = parsedBoard?.otherTeamsDraftedPool || [];
    window.__ffRivalPool = Array.isArray(rivals) ? rivals : [];

    if (parsedBoard?.spatialColumnMatched && roster.length > 0) {
      const lensVal = (document.getElementById('lensSelect')?.value || '').toLowerCase();
      const isRetro = lensVal === 'retrospective' || /retro|end|mid|season/.test(lensVal);
      const platformName = localStorage.getItem('ff_platform') || (typeof activePlatform !== 'undefined' ? activePlatform : 'ESPN');
      const seasonYr = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : (parsedBoard.season || '2026');
      const scoringFmt = parsedBoard.scoring || (document.getElementById('scoringSelect')?.value || 'PPR');

      const normName = (n) => String(n || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
      const findSleeperId = (name, pos, team) => {
        if (pos === 'D/ST' || pos === 'DEF' || /d\/st/i.test(String(name || ''))) {
          return String(team || '').toUpperCase() || null;
        }
        if (typeof cachedPlayersMap !== 'object' || !cachedPlayersMap) return null;
        const low = String(name || '').trim().toLowerCase();
        const clean = normName(name);
        const all = Object.values(cachedPlayersMap);
        const exact = all.find(p => (p.name || '').trim().toLowerCase() === low);
        if (exact) return exact.id;
        const fuzzy = all.find(p => normName(p.name) === clean);
        return fuzzy ? fuzzy.id : null;
      };

      const scoreWeekMini = (s, pos) => {
        if (!s) return null;
        const upPos = String(pos || '').toUpperCase();
        if (upPos === 'D/ST' || upPos === 'DEF') {
          const hasDst = s.pts_allow != null || s.yds_allow != null || s.sack != null || s.gp === 1;
          if (!hasDst) return null;
          let pts = 0;
          const pa = Number(s.pts_allow ?? 21);
          const ya = Number(s.yds_allow ?? 320);
          if (platformName === 'Sleeper') {
            pts += pa === 0 ? 10 : pa <= 6 ? 7 : pa <= 13 ? 4 : pa <= 20 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : -4;
          } else {
            pts += pa === 0 ? 5 : pa <= 6 ? 4 : pa <= 13 ? 3 : pa <= 17 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : pa <= 45 ? -3 : -5;
            pts += ya < 100 ? 5 : ya < 200 ? 3 : ya < 300 ? 2 : ya < 350 ? 0 : ya < 400 ? -1 : ya < 450 ? -3 : ya < 500 ? -5 : ya < 550 ? -6 : -7;
          }
          pts += Number(s.sack || 0) * 1;
          pts += Number(s.int || 0) * 2;
          pts += Number(s.fum_rec || 0) * 2;
          pts += Number(s.safe || 0) * 2;
          pts += Number(s.blk_kick || 0) * 2;
          const tdCount = Math.max(Number(s.def_td || 0) + Number(s.st_td || 0), Number(s.def_st_td || 0));
          pts += tdCount * 6;
          return Number(pts.toFixed(1));
        }
        const played = s.gp === 1 || s.gms_active === 1 || s.pass_att || s.rush_att || s.rec_tgt || s.fgm || s.xpm || s.fgmiss || s.xpmiss;
        if (!played) return null;
        if (upPos === 'K') {
          let pts = 0;
          if (s.fgm_50_59 != null || s.fgm_60p != null) {
            pts += Number(s.fgm_0_19 || 0) * 3 + Number(s.fgm_20_29 || 0) * 3 + Number(s.fgm_30_39 || 0) * 3;
            pts += Number(s.fgm_40_49 || 0) * 4 + Number(s.fgm_50_59 || 0) * 5;
            pts += Number(s.fgm_60p || 0) * (platformName === 'Sleeper' ? 5 : 6);
          } else {
            pts += Number(s.fgm_0_19 || 0) * 3 + Number(s.fgm_20_29 || 0) * 3 + Number(s.fgm_30_39 || 0) * 3;
            pts += Number(s.fgm_40_49 || 0) * 4 + Number(s.fgm_50p || 0) * 5;
          }
          pts += Number(s.fgmiss || 0) * -1 + Number(s.xpm || 0) * 1 + Number(s.xpmiss || 0) * -1;
          return Number(pts.toFixed(1));
        }
        const recMult = scoringFmt === 'PPR' ? 1 : (scoringFmt === 'Half-PPR' ? 0.5 : 0);
        const intPen = platformName === 'Sleeper' ? -1 : -2;
        return Number((
          Number(s.pass_yd || 0) * 0.04 + Number(s.pass_td || 0) * 4 + Number(s.pass_int || 0) * intPen + Number(s.pass_2pt || 0) * 2 +
          Number(s.rush_yd || 0) * 0.1 + Number(s.rush_td || 0) * 6 + Number(s.rush_2pt || 0) * 2 +
          Number(s.rec || 0) * recMult + Number(s.rec_yd || 0) * 0.1 + Number(s.rec_td || 0) * 6 + Number(s.rec_2pt || 0) * 2 +
          Number(s.fum_lost || 0) * -2
        ).toFixed(1));
      };

      // Fetch weekly Sleeper stats once for Retrospective mode (cached in memory across runs)
      let weeklyByWk = {};
      let latestPlayedWk = 0;
      if (isRetro && typeof getSleeperWeekStats === 'function') {
        const tasks = [];
        for (let wk = 1; wk <= 18; wk++) {
          tasks.push(
            getSleeperWeekStats(seasonYr, wk)
              .then(data => {
                if (!data) return;
                const keys = Object.keys(data);
                if (keys.length < 50) return;
                const hasRealGames = keys.some(k => Number(data[k]?.pass_yd || 0) > 100 || Number(data[k]?.rush_yd || 0) > 40);
                if (hasRealGames) {
                  weeklyByWk[wk] = data;
                  if (wk > latestPlayedWk) latestPlayedWk = wk;
                }
              })
              .catch(() => {})
          );
        }
        await Promise.all(tasks);
      }

      const splitWk = Math.max(1, Math.floor(latestPlayedWk / 2));
      const myDraftedIds = new Set();

      const buildWeeklyLog = (p) => {
        if (!isRetro || latestPlayedWk === 0) return '';
        const upPos = (p.pos || '').toUpperCase();
        const pid = findSleeperId(p.name, upPos, p.team);
        if (!pid) return ' [No weekly stats matched]';
        myDraftedIds.add(pid);

        const wkParts = [];
        const vals = [];
        let dnpCount = 0;
        let sum1 = 0, gp1 = 0, sum2 = 0, gp2 = 0;
        for (let wk = 1; wk <= latestPlayedWk; wk++) {
          const val = weeklyByWk[wk] ? scoreWeekMini(weeklyByWk[wk][pid], upPos) : null;
          if (val == null) {
            wkParts.push(`W${wk}:DNP`);
            dnpCount++;
          } else {
            wkParts.push(`W${wk}:${val.toFixed(1)}`);
            vals.push(val);
            if (wk <= splitWk) { sum1 += val; gp1++; } else { sum2 += val; gp2++; }
          }
        }
        const total = vals.reduce((a, b) => a + b, 0);
        const ppg = vals.length ? (total / vals.length) : 0;
        const hi = vals.length ? Math.max(...vals) : 0;
        const lo = vals.length ? Math.min(...vals) : 0;
        const h1 = gp1 ? (sum1 / gp1).toFixed(1) : '0.0';
        const h2 = gp2 ? (sum2 / gp2).toFixed(1) : '0.0';
        return ` | ${vals.length}/${latestPlayedWk} GP (${dnpCount} DNP/bye) · Tot:${total.toFixed(1)} · PPG:${ppg.toFixed(1)} · Hi:${hi.toFixed(1)} Lo:${lo.toFixed(1)} · 1H→2H:${h1}→${h2} => [${wkParts.join(', ')}]`;
      };

      // Scan Sleeper for top 6 second-half emergent breakouts / backups (not on user's drafted roster)
      let breakoutLines = [];
      if (isRetro && latestPlayedWk >= 8 && typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
        const rivalLookup = new Map();
        window.__ffRivalPool.forEach(entry => {
          const s = typeof entry === 'string' ? entry : `${entry.pick} ${entry.name} (${entry.pos}, ${entry.team}) - ${entry.draftedBy || ''}`;
          const m = s.match(/^(\d+)\.\d+\s+(.+?)\s+\(/);
          if (m) rivalLookup.set(normName(m[2]), `Drafted Rd ${m[1]}`);
        });

        const candidates = [];
        for (const [pid, meta] of Object.entries(cachedPlayersMap)) {
          if (myDraftedIds.has(pid)) continue;
          const pos = String(meta?.pos || '').toUpperCase();
          if (!['QB', 'RB', 'WR', 'TE'].includes(pos)) continue;
          const rTag = rivalLookup.get(normName(meta.name));
          if (rTag && /^Drafted Rd [1-5]$/.test(rTag)) continue; // skip obvious early-round studs

          let sum1 = 0, gp1 = 0, sum2 = 0, gp2 = 0;
          for (let wk = 1; wk <= latestPlayedWk; wk++) {
            const val = weeklyByWk[wk] ? scoreWeekMini(weeklyByWk[wk][pid], pos) : null;
            if (val == null) continue;
            if (wk <= splitWk) { sum1 += val; gp1++; } else { sum2 += val; gp2++; }
          }
          if (gp2 < 3) continue;
          const avg1 = gp1 ? sum1 / gp1 : 0;
          const avg2 = sum2 / gp2;
          const minAvg2 = pos === 'QB' ? 17.0 : 11.5;
          const maxAvg1 = pos === 'QB' ? 11.0 : 7.5;
          const gain = avg2 - avg1;
          if (avg2 >= minAvg2 && (gp1 === 0 || avg1 <= maxAvg1) && gain >= 6.0) {
            candidates.push({
              name: meta.name,
              pos,
              team: meta.team || 'FA',
              gp1, gp2, avg1, avg2, gain,
              tag: rTag || 'Undrafted / Waiver'
            });
          }
        }
        candidates.sort((a, b) => b.gain - a.gain);
        const posCap = {};
        const picked = [];
        for (const c of candidates) {
          posCap[c.pos] = (posCap[c.pos] || 0) + 1;
          if (posCap[c.pos] > 2) continue;
          picked.push(c);
          if (picked.length >= 6) break;
        }
        breakoutLines = picked.map(c =>
          `- ${c.name} (${c.pos}, ${c.team}) — 1H: ${c.avg1.toFixed(1)} PPG (${c.gp1}g) → 2H: ${c.avg2.toFixed(1)} PPG (${c.gp2}g) [${c.tag}]`
        );
      }

      const order = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'D/ST', 'DEF', 'K'];
      const buckets = {};
      for (const p of roster) {
        const key = (p.pos || 'FLEX').toUpperCase();
        if (!buckets[key]) buckets[key] = [];
        const pickTag = p.pick ? ` (${p.pick})` : '';
        const teamTag = p.team ? `, ${p.team}` : '';
        buckets[key].push(`${p.name}${teamTag}${pickTag}${buildWeeklyLog(p)}`);
      }
      const lines = [];
      for (const posKey of order) {
        if (buckets[posKey]?.length) {
          const label = posKey === 'DEF' ? 'D/ST' : posKey;
          if (isRetro) {
            lines.push(`${label} (${buckets[posKey].length}):\n  - ` + buckets[posKey].join('\n  - '));
          } else {
            lines.push(`${label} (${buckets[posKey].length}): ${buckets[posKey].join(' | ')}`);
          }
        }
      }
      const myCount = roster.length;

      if (isRetro && latestPlayedWk > 0) {
        systemPersonaOverride =
          `You are a blunt, hindsight-driven Fantasy Football Post-Mortem Analyst (${platformName} ${seasonYr} ${scoringFmt}). ` +
          `Judge "${myTeam}" STRICTLY on the actual ${seasonYr} Weeks 1–${latestPlayedWk} weekly game logs, DNP missed games, boom-bust swings, and 1H→2H trends supplied by the user. ` +
          `ZERO nostalgia for big names or preseason ADP hype: NEVER praise an early-round pick (Rounds 1–3) as a "great value" or "fantastic return" if they missed multiple weeks (DNP) or delivered low/inconsistent PPG. ` +
          `ONLY treat players listed under YOUR EXACT DRAFTED ROSTER as owned/drafted by "${myTeam}" — never confuse emergent breakouts with drafted players. ` +
          `Since spatialColumnMatched is true and smudgedOrUnverifiedCells is empty, do NOT output a "Clarifying Questions" section. Keep under 550 words.`;

        groundedPrompt =
          `End-of-Season Retrospective (Weeks 1–${latestPlayedWk} ACTUAL ${platformName} ${scoringFmt} Stats) for "${myTeam}" (${myCount} drafted picks):\n\n` +
          `YOUR EXACT DRAFTED ROSTER & GAME-BY-GAME LOGS:\n` +
          lines.join('\n') + `\n\n` +
          (breakoutLines.length
            ? `TOP SECOND-HALF EMERGENT BACKUPS / BREAKOUTS (Weeks ${splitWk + 1}–${latestPlayedWk} vs 1–${splitWk}, NOT on your drafted list):\n` + breakoutLines.join('\n') + `\n\n`
            : '') +
          `Provide a blunt, data-backed post-mortem:\n` +
          `1. **Overall Retrospective Grade** (single letter grade + 2-sentence verdict based purely on real W1–W${latestPlayedWk} production)\n` +
          `2. **Biggest Draft Busts / Missed-Game Regrets** (call out early picks with low PPG, dud weeks, or multiple DNPs — cite actual week numbers)\n` +
          `3. **True Hits & Steady Anchors** (picks who actually returned strong or surging 1H→2H production)\n` +
          `4. **Boom-Bust Patterns & Positional Breakdown** (QB, RB, WR, TE, D/ST, K — mention weekly highs/lows and streaks)\n` +
          `5. **Missed Second-Half Emergent Targets** (reference 2–3 players from the Second-Half Emergent list above who could have saved weak spots)`;
      } else {
        systemPersonaOverride =
          `You are an optimistic, sharp Draft Room Strategist (${platformName} ${seasonYr} ${scoringFmt}). ` +
          `Evaluate "${myTeam}" purely from a Pre-Week 1 draft-day perspective: positional scarcity, ADP/round value, upside, and roster construction — NO mid-season hindsight. ` +
          `ONLY evaluate players listed under YOUR EXACT ROSTER — never invent players or borrow rivals. ` +
          `Since spatialColumnMatched is true and smudgedOrUnverifiedCells is empty, do NOT output a "Clarifying Questions" section. Keep under 450 words.`;

        groundedPrompt =
          `Official ${parsedBoard.leagueSize || 16}-Team ${scoringFmt} Draft Board for "${myTeam}" (${myCount} picks).\n` +
          `YOUR EXACT ROSTER (ONLY players you drafted — do NOT add anyone else):\n` +
          lines.join('\n') + `\n\n` +
          `Provide:\n` +
          `1. **Overall Grade** (single letter grade + 2-sentence draft-day summary)\n` +
          `2. **Best Value Picks** (2–3 picks from the list above)\n` +
          `3. **Biggest Concerns / Weaknesses** (2–3 honest points entering Week 1)\n` +
          `4. **Positional Breakdown** (QB, RB, WR, TE, D/ST, K — mention only players listed above)\n` +
          `5. **Top 2 Moves Entering Week 1** (early waiver/trade strategy, no invented players)`;
      }
    }
  } catch (err) {
    console.warn('Film Room prompt builder fallback:', err);
  }

  filmChatHistory = [
    {
      role: 'system',
      content:
        `You are the Fantasy Fan Film Room coach (${activePlatform} ${activeSeason}). ${lensInstruction} ` +
        `CRITICAL INTERVIEW RULE: Treat smudged or unverified cells like an unreadable number on a work document—NEVER guess or invent players. If smudgedOrUnverifiedCells has entries, or if spatialColumnMatched is false, or if expected positions (QB/RB/WR/TE/K/DEF) appear cut off, start with a **Clarifying Questions** section asking the user to confirm those exact cells before giving a final verdict. ` +
        `HARD STOP: If myTeam.autoExtractedRoster is empty AND User Clarifications has no player list, DO NOT assign a letter grade and DO NOT evaluate stray names from otherTeamsDraftedPool—stop and ask the user to paste their drafted players. Otherwise evaluate "${myTeam}" strictly on myTeam.autoExtractedRoster (plus User Clarifications), using otherTeamsDraftedPool only for league context. ` +
        `NEVER mention or recommend any player not listed in Verified Active Players. Keep under 350 words.`,
    },
    { role: 'user', content: groundedPrompt },
  ];

  if (typeof systemPersonaOverride === 'string' && systemPersonaOverride && filmChatHistory[0]?.role === 'system') {
    filmChatHistory[0].content = systemPersonaOverride;
  }
  const { body: assistantBody, badge } = appendChatBubble('assistant', `Inspecting "${myTeam}" & checking for smudged cells...`);

  try {
    const reply = await streamOllamaChat(
      filmChatHistory,
      (liveText) => {
        assistantBody.textContent = liveText;
        filmChatThread.scrollTop = filmChatThread.scrollHeight;
      },
      activeAbortController.signal
    );
    filmChatHistory.push({ role: 'assistant', content: reply });
    attachVerificationBadge(badge, reply, false);
  } catch (err) {
    assistantBody.textContent =
      err.name === 'AbortError' ? 'Generation stopped.' : `Error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run AI Film Room';
    stopStreamBtn.classList.add('hidden');
    activeAbortController = null;
  }
});

async function sendFollowup() {
  const input = document.getElementById('followupInput');
  const sendBtn = document.getElementById('sendFollowupBtn');
  const text = input.value.trim();
  if (!text) return;

  if (filmChatHistory.length === 0) {
    appendChatBubble('assistant', 'Click "Run AI Film Room" above first to start a session.');
    return;
  }

  if (activeAbortController) activeAbortController.abort();
  activeAbortController = new AbortController();

  input.value = '';
  sendBtn.disabled = true;
  sendBtn.textContent = 'Replying...';
  stopStreamBtn.classList.remove('hidden');

  appendChatBubble('user', text);
  if (typeof systemPersonaOverride === 'string' && systemPersonaOverride && filmChatHistory[0]?.role === 'system') {
    filmChatHistory[0].content = systemPersonaOverride;
  }
  const { body: assistantBody, badge } = appendChatBubble('assistant', 'Updating analysis with your answers...');

  let promptText = text;
  if (/Round\s+1\b/i.test(text) && /Round\s+2\b/i.test(text) && text.length > 1500) {
    const targetTeam = (teamNameInput?.value || '').trim().toLowerCase().replace(/\s*\([^)]*\)\s*/g, '').trim();
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const myPicks = [];
    let curRound = '';
    for (let i = 0; i < lines.length; i++) {
      const rMatch = lines[i].match(/^Round\s+(\d+)/i);
      if (rMatch) { curRound = `R${rMatch[1]}`; continue; }
      const lower = lines[i].toLowerCase();
      if (targetTeam && lower.includes(targetTeam) && i >= 1) {
        const playerLine = lines[i - 1];
        const pickNo = i >= 2 && /^\d+$/.test(lines[i - 2]) ? `.${lines[i - 2]}` : '';
        if (playerLine && !/^(NO\.|Player|Team)$/i.test(playerLine)) {
          myPicks.push(`${curRound}${pickNo}: ${playerLine}`);
        }
      }
    }
    if (myPicks.length > 0) {
      promptText = `Here is my complete extracted draft roster for "${teamNameInput?.value || 'My Team'}":\n` + myPicks.join('\n') + `\n\nPlease evaluate my draft with a grade, best picks, misses, and biggest strengths/weaknesses.`;
    } else if (text.length > 4500) {
      promptText = text.slice(0, 4500) + '\n[...truncated to fit local model context...]';
    }
  }
    let rivalRoundSnippet = '';
  const roundMatch = promptText.match(/\b(?:round|rd|r)\s*(\d{1,2})\b/i);
  if (roundMatch && Array.isArray(window.__ffRivalPool) && window.__ffRivalPool.length > 0) {
    const rNum = roundMatch[1];
    const rPrefix = `${rNum}.`;
    const hits = window.__ffRivalPool
      .filter((entry) => typeof entry === 'string' ? entry.startsWith(rPrefix) : String(entry?.pick || '').startsWith(rPrefix))
      .slice(0, 16)
      .map((entry) => typeof entry === 'string' ? entry : `${entry.pick} ${entry.name} (${entry.pos}, ${entry.team}) - ${entry.draftedBy || ''}`);
    if (hits.length) {
      rivalRoundSnippet = `\n\n[Rival Picks in Round ${rNum}]:\n` + hits.join('\n');
    }
  }
  const extraContext = buildLiveNflContext(promptText) + rivalRoundSnippet;
  filmChatHistory.push({
    role: 'user',
    content:
      `${promptText}\n\n` +
      `[User Clarification Resolved — Accept these facts as confirmed ground truth, do NOT re-ask resolved questions, and revise your draft grade accordingly]\n` +
      `${extraContext}`,
  });

  try {
    const reply = await streamOllamaChat(
      filmChatHistory,
      (liveText) => {
        assistantBody.textContent = liveText;
        filmChatThread.scrollTop = filmChatThread.scrollHeight;
      },
      activeAbortController.signal
    );
    filmChatHistory.push({ role: 'assistant', content: reply });
    attachVerificationBadge(badge, reply, true);
  } catch (err) {
    assistantBody.textContent =
      err.name === 'AbortError' ? 'Reply stopped.' : `Error: ${err.message}`;
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send Reply';
    stopStreamBtn.classList.add('hidden');
    activeAbortController = null;
  }
}

document.getElementById('sendFollowupBtn').addEventListener('click', sendFollowup);
document.getElementById('followupInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendFollowup();
  }
});

syncNflSeason().then(loadWire);
setInterval(loadWire, 2 * 60 * 1000);

document.getElementById('recheckCookieBtn')?.addEventListener('click', async () => {
  const ok = await syncPrivateEspnRelay();
  if (ok) renderWire();
});

document.getElementById('toggleMovesBtn')?.addEventListener('click', () => {
  document.getElementById('waiverMovesList')?.classList.toggle('hidden');
});