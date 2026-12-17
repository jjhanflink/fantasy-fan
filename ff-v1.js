(() => {
  'use strict';

  const NFL_TEAMS_32 = [
    ['ARI', 'Cardinals D/ST'], ['ATL', 'Falcons D/ST'], ['BAL', 'Ravens D/ST'], ['BUF', 'Bills D/ST'],
    ['CAR', 'Panthers D/ST'], ['CHI', 'Bears D/ST'], ['CIN', 'Bengals D/ST'], ['CLE', 'Browns D/ST'],
    ['DAL', 'Cowboys D/ST'], ['DEN', 'Broncos D/ST'], ['DET', 'Lions D/ST'], ['GB', 'Packers D/ST'],
    ['HOU', 'Texans D/ST'], ['IND', 'Colts D/ST'], ['JAX', 'Jaguars D/ST'], ['KC', 'Chiefs D/ST'],
    ['LV', 'Raiders D/ST'], ['LAC', 'Chargers D/ST'], ['LAR', 'Rams D/ST'], ['MIA', 'Dolphins D/ST'],
    ['MIN', 'Vikings D/ST'], ['NE', 'Patriots D/ST'], ['NO', 'Saints D/ST'], ['NYG', 'Giants D/ST'],
    ['NYJ', 'Jets D/ST'], ['PHI', 'Eagles D/ST'], ['PIT', 'Steelers D/ST'], ['SF', '49ers D/ST'],
    ['SEA', 'Seahawks D/ST'], ['TB', 'Buccaneers D/ST'], ['TEN', 'Titans D/ST'], ['WAS', 'Commanders D/ST']
  ];

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const normName = (s) => String(s || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  const getSeason = () => (typeof activeSeason !== 'undefined' && activeSeason) ? String(activeSeason) : '2026';
  const getScoring = () => document.getElementById('scoringSelect')?.value || 'PPR';
  const getPlatform = () => localStorage.getItem('ff_platform') || 'ESPN';

  window.__ffSeasonStatsCache = window.__ffSeasonStatsCache || {};
  window.__ffNflInjuries = window.__ffNflInjuries || null;

  function calcFantasyPts(s, pos, scoringFmt, platformName) {
    if (!s) return 0;
    const upPos = String(pos || '').toUpperCase();
    if (upPos === 'D/ST' || upPos === 'DEF') {
      if (typeof s.pts_std === 'number') return Number(s.pts_std.toFixed(1));
      const sacks = Number(s.sack || 0);
      const ints = Number(s.int || 0);
      const fums = Number(s.fum_rec || 0);
      const tds = Math.max(Number(s.def_td || 0) + Number(s.st_td || 0), Number(s.def_st_td || 0));
      return Number((sacks + ints * 2 + fums * 2 + tds * 6).toFixed(1));
    }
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
  }

  async function fetchSeasonStats(season) {
    if (window.__ffSeasonStatsCache[season]) return window.__ffSeasonStatsCache[season];
    try {
      const res = await fetch(`https://api.sleeper.app/v1/stats/nfl/regular/${encodeURIComponent(season)}`);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object' && Object.keys(data).length > 50) {
          window.__ffSeasonStatsCache[season] = data;
          return data;
        }
      }
    } catch (_) {}
    return {};
  }

  async function getPlayersDirectory() {
    if (typeof cachedPlayersMap !== 'undefined' && cachedPlayersMap && Object.keys(cachedPlayersMap).length > 50) {
      return cachedPlayersMap;
    }
    try {
      const raw = localStorage.getItem('ff_players_map');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Object.keys(parsed).length > 50) return parsed;
      }
    } catch (_) {}
    try {
      const res = await fetch('https://api.sleeper.app/v1/players/nfl');
      const all = await res.json();
      const slim = {};
      const validPos = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);
      for (const [id, p] of Object.entries(all)) {
        if (p && p.active && validPos.has(p.position)) {
          slim[id] = {
            id,
            name: p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim(),
            pos: p.position,
            team: p.team || 'FA'
          };
        }
      }
      return slim;
    } catch (_) {
      return {};
    }
  }

  async function streamLocalOllama(messages, onChunk) {
    const model = document.getElementById('modelSelect')?.value || localStorage.getItem('ff_model') || 'gemma3:4b';
    const res = await fetch('http://localhost:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: true,
        options: { num_ctx: 16384, temperature: 0.15, num_predict: 1200 },
        messages
      })
    });
    if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status} (make sure Ollama is running locally).`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let full = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const obj = JSON.parse(line);
        if (obj.message?.content) {
          full += obj.message.content;
          if (onChunk) onChunk(full);
        }
      }
    }
    return full;
  }

  // ===================================================================
  // MODULE 1: Official nflverse Weekly Injury Reports in Player Inspector
  // ===================================================================
  async function loadNflverseInjuries() {
    const season = getSeason();
    try {
      const res = await fetch(`/api/injuries?season=${encodeURIComponent(season)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.ok && data.injuries) {
        window.__ffNflInjuries = data.injuries;
      }
    } catch (_) {}
  }

  function initInjuryInspectorEnricher() {
    loadNflverseInjuries();
    const body = document.getElementById('inspectorBody');
    const title = document.getElementById('inspectorTitle');
    if (!body || !title) return;

    let busy = false;
    const applyInjuryReasons = () => {
      if (busy || !window.__ffNflInjuries) return;
      const rows = body.querySelectorAll('.ff-missing-week-row:not([data-ff-inj="1"])');
      if (!rows.length) return;

      const rawName = (title.textContent || '').split('·')[0].replace(/^(QB|RB|WR|TE|K)\s+/i, '').trim();
      const playerInj = window.__ffNflInjuries[normName(rawName)];

      busy = true;
      try {
        rows.forEach((tr) => {
          tr.dataset.ffInj = '1';
          if (!playerInj) return;
          const wkTxt = (tr.children[0]?.textContent || '').trim();
          const m = wkTxt.match(/(\d{1,2})/);
          if (!m) return;
          const info = playerInj[String(Number(m[1]))];
          if (!info) return;

          const reasonCell = tr.querySelector('.ff-missing-reason') || tr.children[2] || tr.children[1];
          if (!reasonCell || /BYE/i.test(reasonCell.textContent || '')) return;

          const parts = [];
          if (info.status) parts.push(info.status);
          if (info.injury) parts.push(info.injury);
          if (!info.status && info.practice) parts.push(info.practice);
          if (!parts.length) return;

          const isOut = /out|ir|pup|doubtful/i.test(info.status || '');
          reasonCell.style.color = isOut ? '#f87171' : '#f59e0b';
          reasonCell.textContent = `${parts.join(' · ')} (Official NFL Report)`;
        });
      } finally {
        busy = false;
      }
    };

    const obs = new MutationObserver(() => applyInjuryReasons());
    obs.observe(body, { childList: true, subtree: true });
  }

  // ===================================================================
  // MODULE 2: Verified 2026 Stats Summary Table Above Film Room Thread
  // ===================================================================
  function initFilmRoomStatsTable() {
    const analyzeBtn = document.getElementById('analyzeDraftBtn');
    const resetBtn = document.getElementById('resetChatBtn');
    const thread = document.getElementById('filmChatThread');
    if (!analyzeBtn || !thread) return;

    const getOrCreateBox = () => {
      let box = document.getElementById('ffFilmStatsSummaryCard');
      if (!box) {
        box = document.createElement('div');
        box.id = 'ffFilmStatsSummaryCard';
        box.style.cssText = 'display:none; margin-bottom:12px; padding:10px 12px; border:1px solid #334155; border-radius:8px; background:rgba(15,23,42,0.78);';
        thread.parentElement.insertBefore(box, thread);
      }
      return box;
    };

    resetBtn?.addEventListener('click', () => {
      const box = document.getElementById('ffFilmStatsSummaryCard');
      if (box) { box.style.display = 'none'; box.innerHTML = ''; }
    });

    analyzeBtn.addEventListener('click', async () => {
      const box = getOrCreateBox();
      let parsed = null;
      try {
        parsed = JSON.parse(document.getElementById('draftInput')?.value || '{}');
      } catch (_) {
        box.style.display = 'none';
        return;
      }
      const roster = parsed?.myTeam?.autoExtractedRoster || [];
      if (!roster.length) {
        box.style.display = 'none';
        return;
      }

      const seasonYr = getSeason();
      const scoringFmt = parsed.scoring || getScoring();
      const platformName = getPlatform();
      const playersMap = await getPlayersDirectory();

      // Gather weekly stats from app.js cache (or fetch if needed)
      const weeklyByWk = {};
      let latestWk = 0;
      const tasks = [];
      for (let wk = 1; wk <= 18; wk++) {
        const loader = (typeof getSleeperWeekStats === 'function')
          ? getSleeperWeekStats(seasonYr, wk)
          : fetch(`https://api.sleeper.app/v1/stats/nfl/regular/${seasonYr}/${wk}`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
        tasks.push(
          Promise.resolve(loader).then(d => {
            if (!d) return;
            const keys = Object.keys(d);
            if (keys.length < 50) return;
            const real = keys.some(k => Number(d[k]?.pass_yd || 0) > 100 || Number(d[k]?.rush_yd || 0) > 40);
            if (real) {
              weeklyByWk[wk] = d;
              if (wk > latestWk) latestWk = wk;
            }
          }).catch(() => {})
        );
      }
      await Promise.all(tasks);
      if (latestWk === 0) return;

      const splitWk = Math.max(1, Math.floor(latestWk / 2));
      const allPlayers = Object.values(playersMap || {});
      const findId = (p) => {
        const upPos = String(p.pos || '').toUpperCase();
        if (upPos === 'D/ST' || upPos === 'DEF' || /d\/st/i.test(p.name || '')) return String(p.team || '').toUpperCase();
        const low = String(p.name || '').trim().toLowerCase();
        const exact = allPlayers.find(x => (x.name || '').trim().toLowerCase() === low);
        if (exact) return exact.id;
        const clean = normName(p.name);
        const fuzzy = allPlayers.find(x => normName(x.name) === clean);
        return fuzzy ? fuzzy.id : null;
      };

      const posOrder = { QB: 1, RB: 2, WR: 3, TE: 4, FLEX: 5, 'D/ST': 6, DEF: 6, K: 7 };
      const rows = roster.map(p => {
        const upPos = String(p.pos || 'FLEX').toUpperCase();
        const pid = findId(p);
        const vals = [];
        let sum1 = 0, gp1 = 0, sum2 = 0, gp2 = 0;
        for (let wk = 1; wk <= latestWk; wk++) {
          const st = pid && weeklyByWk[wk] ? weeklyByWk[wk][pid] : null;
          if (!st) continue;
          const played = (upPos === 'D/ST' || upPos === 'DEF')
            ? (st.pts_allow != null || st.yds_allow != null || st.sack != null || st.gp === 1)
            : (st.gp === 1 || st.gms_active === 1 || st.pass_att || st.rush_att || st.rec_tgt || st.fgm || st.xpm);
          if (!played) continue;
          const pts = calcFantasyPts(st, upPos, scoringFmt, platformName);
          vals.push(pts);
          if (wk <= splitWk) { sum1 += pts; gp1++; } else { sum2 += pts; gp2++; }
        }
        const total = vals.reduce((a, b) => a + b, 0);
        const ppg = vals.length ? total / vals.length : 0;
        const hi = vals.length ? Math.max(...vals) : 0;
        const lo = vals.length ? Math.min(...vals) : 0;
        const h1 = gp1 ? (sum1 / gp1).toFixed(1) : '—';
        const h2 = gp2 ? (sum2 / gp2).toFixed(1) : '—';
        return {
          pos: upPos === 'DEF' ? 'D/ST' : upPos,
          order: posOrder[upPos] || 9,
          name: p.name,
          team: p.team || 'FA',
          pick: p.pick || '—',
          gp: vals.length,
          total: total.toFixed(1),
          ppg: ppg.toFixed(1),
          hi: vals.length ? hi.toFixed(1) : '—',
          lo: vals.length ? lo.toFixed(1) : '—',
          trend: `${h1} → ${h2}`,
          upTrend: gp1 > 0 && gp2 > 0 && (sum2 / gp2) > (sum1 / gp1)
        };
      }).sort((a, b) => a.order - b.order);

      box.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:0.86rem; color:#38bdf8;">Verified ${esc(seasonYr)} Ground-Truth Roster Stats (W1–W${latestWk} · ${esc(platformName)} ${esc(scoringFmt)})</strong>
          <button id="ffToggleStatsTblBtn" type="button" style="padding:3px 9px; font-size:0.76rem; border-radius:5px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;">Hide Table</button>
        </div>
        <div id="ffFilmStatsTblWrap" style="margin-top:8px; overflow-x:auto;">
          <table class="gamelog-table" style="width:100%; font-size:0.78rem;">
            <thead>
              <tr>
                <th>Pos</th><th>Player</th><th>Pick</th><th>GP</th><th>Total</th><th>PPG</th><th>Best</th><th>Worst</th><th>1H → 2H</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => `
                <tr>
                  <td style="color:#94a3b8; font-weight:700;">${esc(r.pos)}</td>
                  <td style="color:#f8fafc;">${esc(r.name)} <span style="color:#64748b;">(${esc(r.team)})</span></td>
                  <td>${esc(r.pick)}</td>
                  <td>${r.gp}/${latestWk}</td>
                  <td>${r.total}</td>
                  <td class="fpts-cell">${r.ppg}</td>
                  <td>${r.hi}</td>
                  <td>${r.lo}</td>
                  <td style="color:${r.upTrend ? '#4ade80' : '#cbd5e1'};">${esc(r.trend)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      box.style.display = 'block';

      document.getElementById('ffToggleStatsTblBtn')?.addEventListener('click', (e) => {
        const wrap = document.getElementById('ffFilmStatsTblWrap');
        if (!wrap) return;
        const hidden = wrap.style.display === 'none';
        wrap.style.display = hidden ? 'block' : 'none';
        e.target.textContent = hidden ? 'Hide Table' : 'Show Table';
      });
    });
  }

  // ===================================================================
  // SHARED TAB INJECTION HELPER
  // ===================================================================
  function registerNewTab(tabId, label, panelHtml) {
    const nav = document.querySelector('nav.tabs');
    const main = document.querySelector('main');
    if (!nav || !main || document.getElementById(`tab-${tabId}`)) return null;

    const btn = document.createElement('button');
    btn.className = 'tab';
    btn.dataset.tab = tabId;
    btn.textContent = label;
    const rulesBtn = nav.querySelector('[data-tab="rules"]');
    if (rulesBtn) nav.insertBefore(btn, rulesBtn);
    else nav.appendChild(btn);

    const section = document.createElement('section');
    section.id = `tab-${tabId}`;
    section.className = 'panel';
    section.innerHTML = panelHtml;
    main.appendChild(section);

    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab, .panel').forEach(el => el.classList.remove('active'));
      btn.classList.add('active');
      section.classList.add('active');
    });

    return { btn, section };
  }

  // ===================================================================
  // MODULE 3: BUILT-IN TURBO MOCK DRAFT SIMULATOR (Phase 1 Complete)
  // ===================================================================
  function initMockDraftSimulator() {
    const created = registerNewTab('mock', 'Mock Draft', `
      <div class="card">
        <div class="row-between" style="margin-bottom:10px; gap:10px; flex-wrap:wrap;">
          <h2 style="margin-bottom:0;">Turbo Mock Draft Simulator</h2>
          <span id="mockStatusBadge" class="muted-note" style="font-size:0.82rem;">Configure your league and click Start Mock Draft</span>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(135px, 1fr)); gap:10px; margin-bottom:12px;">
          <div>
            <label for="mockTeamsSel" style="font-size:0.78rem; color:#94a3b8;">League Size</label>
            <select id="mockTeamsSel">
              <option value="8">8-Team</option>
              <option value="10">10-Team</option>
              <option value="12" selected>12-Team</option>
              <option value="14">14-Team</option>
              <option value="16">16-Team</option>
            </select>
          </div>
          <div>
            <label for="mockScoringSel" style="font-size:0.78rem; color:#94a3b8;">Scoring</label>
            <select id="mockScoringSel">
              <option value="PPR" selected>PPR</option>
              <option value="Half-PPR">Half-PPR</option>
              <option value="Standard">Standard</option>
            </select>
          </div>
          <div>
            <label for="mockSlotSel" style="font-size:0.78rem; color:#94a3b8;">Your Draft Slot</label>
            <select id="mockSlotSel"><option value="random">Random Slot</option></select>
          </div>
          <div>
            <label for="mockRoundsSel" style="font-size:0.78rem; color:#94a3b8;">Rounds</label>
            <select id="mockRoundsSel">
              <option value="10">10 Rounds (Turbo)</option>
              <option value="12">12 Rounds</option>
              <option value="16" selected>16 Rounds (Full)</option>
            </select>
          </div>
        </div>
        <div class="btn-row" style="margin-top:0; flex-wrap:wrap;">
          <button id="mockStartBtn" type="button" class="btn-primary" style="flex:0 0 auto;">Start New Mock</button>
          <button id="mockAutoPickBtn" type="button" class="btn-secondary" style="flex:0 0 auto;" disabled>Auto-Pick My Turn</button>
          <button id="mockSimRestBtn" type="button" class="btn-secondary" style="flex:0 0 auto;" disabled>Sim Rest of Draft</button>
          <button id="mockSendFilmBtn" type="button" class="btn-primary" style="flex:0 0 auto; background:#16a34a; border-color:#15803d;" disabled>Grade in Film Room →</button>
        </div>
      </div>

      <div id="mockBoardWrap" style="display:none; grid-template-columns:repeat(auto-fit, minmax(290px, 1fr)); gap:12px;">
        <div class="card" style="margin-bottom:0;">
          <div class="row-between" style="margin-bottom:8px; gap:8px; flex-wrap:wrap;">
            <h2 style="margin-bottom:0; font-size:0.98rem;">Available Players</h2>
            <input id="mockSearchInput" type="text" placeholder="Search player..." style="max-width:170px; padding:5px 8px; font-size:0.8rem;" />
          </div>
          <div id="mockPosFilters" style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:8px;">
            ${['ALL', 'QB', 'RB', 'WR', 'TE', 'D/ST', 'K'].map(pos => `
              <button type="button" class="mock-pos-btn" data-pos="${pos}" style="padding:4px 8px; font-size:0.74rem; border-radius:6px; border:1px solid #334155; background:${pos === 'ALL' ? '#0284c7' : '#0f172a'}; color:#f8fafc; cursor:pointer;">${pos}</button>
            `).join('')}
          </div>
          <div id="mockAvailList" style="max-height:460px; overflow-y:auto;"></div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <h2 id="mockMyRosterTitle" style="margin-bottom:8px; font-size:0.98rem;">Your Drafted Roster (0)</h2>
          <div id="mockMyRosterList" style="max-height:495px; overflow-y:auto;"></div>
        </div>

        <div class="card" style="margin-bottom:0;">
          <h2 style="margin-bottom:8px; font-size:0.98rem;">Live Draft Ticker</h2>
          <div id="mockTickerList" style="max-height:495px; overflow-y:auto; font-size:0.82rem;"></div>
        </div>
      </div>
    `);
    if (!created) return;

    const teamsSel = document.getElementById('mockTeamsSel');
    const scoringSel = document.getElementById('mockScoringSel');
    const slotSel = document.getElementById('mockSlotSel');
    const roundsSel = document.getElementById('mockRoundsSel');
    const statusBadge = document.getElementById('mockStatusBadge');
    const boardWrap = document.getElementById('mockBoardWrap');

    // Sync defaults with main app settings
    if (document.getElementById('teamCountSelect')?.value) teamsSel.value = document.getElementById('teamCountSelect').value;
    if (document.getElementById('scoringSelect')?.value) scoringSel.value = document.getElementById('scoringSelect').value;

    const rebuildSlotOptions = () => {
      const n = Number(teamsSel.value || 12);
      const prev = slotSel.value;
      slotSel.innerHTML = '<option value="random">Random Slot</option>' +
        Array.from({ length: n }, (_, i) => `<option value="${i + 1}">Pick #${i + 1}</option>`).join('');
      if (prev && Number(prev) <= n) slotSel.value = prev;
    };
    rebuildSlotOptions();
    teamsSel.addEventListener('change', rebuildSlotOptions);

    let mockState = null;
    let activePosFilter = 'ALL';

    document.querySelectorAll('.mock-pos-btn').forEach(b => {
      b.addEventListener('click', () => {
        activePosFilter = b.dataset.pos;
        document.querySelectorAll('.mock-pos-btn').forEach(x => {
          x.style.background = x.dataset.pos === activePosFilter ? '#0284c7' : '#0f172a';
        });
        renderMockUI();
      });
    });

    document.getElementById('mockSearchInput')?.addEventListener('input', () => renderMockUI());

    async function buildPlayerPool(scoringFmt) {
      const seasonYr = getSeason();
      const platformName = getPlatform();
      const [playersMap, seasonStats] = await Promise.all([getPlayersDirectory(), fetchSeasonStats(seasonYr)]);

      // Position scarcity multiplier so early rounds mirror real fantasy ADP (RBs/WRs/elite TEs before mid QBs/Ks)
      const posWeight = { RB: 1.24, WR: 1.20, TE: 1.08, QB: 0.72, K: 0.48, 'D/ST': 0.50 };
      const pool = [];
      const seen = new Set();

      for (const [id, p] of Object.entries(playersMap || {})) {
        const upPos = String(p.pos || '').toUpperCase();
        if (!['QB', 'RB', 'WR', 'TE', 'K'].includes(upPos)) continue;
        if (!p.name || p.team === 'FA') continue;
        const st = seasonStats[id];
        const total = st ? calcFantasyPts(st, upPos, scoringFmt, platformName) : 0;
        const gp = st ? Number(st.gp || st.gms_active || 0) : 0;
        const ppg = gp > 0 ? total / gp : 0;
        if (total < 15 && gp === 0) continue;
        const adpScore = (total * 0.65 + ppg * 10 * 0.35) * (posWeight[upPos] || 1);
        pool.push({ id, name: p.name, pos: upPos, team: p.team || 'FA', total: Number(total.toFixed(1)), ppg: Number(ppg.toFixed(1)), adpScore });
        seen.add(normName(p.name));
      }

      // Add all 32 NFL D/STs
      for (const [abbr, label] of NFL_TEAMS_32) {
        const st = seasonStats[abbr];
        const total = st ? Math.max(45, calcFantasyPts(st, 'D/ST', scoringFmt, platformName)) : 75;
        const ppg = Number((total / 14).toFixed(1));
        pool.push({ id: abbr, name: label, pos: 'D/ST', team: abbr, total: Number(total.toFixed(1)), ppg, adpScore: total * 0.52 });
      }

      pool.sort((a, b) => b.adpScore - a.adpScore);
      pool.forEach((p, idx) => { p.rank = idx + 1; });
      return pool.slice(0, 340);
    }

    function currentPicker(st) {
      const round = Math.floor(st.pickIndex / st.teamCount) + 1;
      const offset = st.pickIndex % st.teamCount;
      const teamIdx = (round % 2 === 1) ? offset : (st.teamCount - 1 - offset);
      return { round, pickInRound: offset + 1, teamIdx };
    }

    function pickTag(round, pickInRound) {
      return `${round}.${String(pickInRound).padStart(2, '0')}`;
    }

    function botChoosePlayer(st, teamIdx, round) {
      const counts = st.botCounts[teamIdx];
      const avail = st.available;
      if (!avail.length) return null;

      // Enforce realistic fantasy roster construction
      const wantK = round >= st.rounds - 1 && counts.K === 0;
      const wantDst = round >= st.rounds - 2 && counts['D/ST'] === 0;
      const wantQb = round >= 6 && round <= 11 && counts.QB === 0;
      const wantTe = round >= 5 && round <= 10 && counts.TE === 0;

      let candidates = avail;
      if (wantDst && avail.some(p => p.pos === 'D/ST')) candidates = avail.filter(p => p.pos === 'D/ST');
      else if (wantK && avail.some(p => p.pos === 'K')) candidates = avail.filter(p => p.pos === 'K');
      else if (wantQb && avail.some(p => p.pos === 'QB')) candidates = avail.filter(p => p.pos === 'QB');
      else if (wantTe && avail.some(p => p.pos === 'TE')) candidates = avail.filter(p => p.pos === 'TE');
      else {
        candidates = avail.filter(p => {
          if (p.pos === 'K' && (round < st.rounds - 2 || counts.K >= 1)) return false;
          if (p.pos === 'D/ST' && (round < st.rounds - 3 || counts['D/ST'] >= 1)) return false;
          if (p.pos === 'QB' && counts.QB >= 2) return false;
          if (p.pos === 'TE' && counts.TE >= 2) return false;
          if (p.pos === 'RB' && counts.RB >= 7) return false;
          if (p.pos === 'WR' && counts.WR >= 7) return false;
          return true;
        });
        if (!candidates.length) candidates = avail;
      }

      const poolWindow = Math.min(4, candidates.length);
      const chosen = candidates[Math.floor(Math.random() * poolWindow)];
      return chosen;
    }

    function executePick(player) {
      if (!mockState || mockState.done || !player) return;
      const { round, pickInRound, teamIdx } = currentPicker(mockState);
      const idx = mockState.available.findIndex(p => p.id === player.id);
      if (idx >= 0) mockState.available.splice(idx, 1);

      const tag = pickTag(round, pickInRound);
      const isMe = teamIdx === mockState.mySlotIdx;
      const counts = mockState.botCounts[teamIdx];
      counts[player.pos] = (counts[player.pos] || 0) + 1;

      const pickObj = {
        pick: tag,
        round,
        name: player.name,
        pos: player.pos,
        team: player.team,
        draftedBy: isMe ? mockState.myTeamName : `CPU Team ${teamIdx + 1}`,
        isMe
      };
      mockState.history.unshift(pickObj);
      if (isMe) mockState.myPicks.push(pickObj);
      else mockState.rivalPicks.push(`${tag} ${player.name} (${player.pos}, ${player.team}) - CPU Team ${teamIdx + 1}`);

      mockState.pickIndex += 1;
      if (mockState.pickIndex >= mockState.totalPicks) {
        mockState.done = true;
      }
    }

    function advanceBotsUntilMyTurn() {
      if (!mockState) return;
      while (!mockState.done) {
        const { round, teamIdx } = currentPicker(mockState);
        if (teamIdx === mockState.mySlotIdx) break;
        const botPick = botChoosePlayer(mockState, teamIdx, round);
        if (!botPick) { mockState.done = true; break; }
        executePick(botPick);
      }
      renderMockUI();
    }

    function renderMockUI() {
      if (!mockState) return;
      boardWrap.style.display = 'grid';

      const autoBtn = document.getElementById('mockAutoPickBtn');
      const simBtn = document.getElementById('mockSimRestBtn');
      const sendBtn = document.getElementById('mockSendFilmBtn');

      if (mockState.done) {
        statusBadge.innerHTML = `<strong style="color:#4ade80;">✅ Mock Draft Complete!</strong> ${mockState.myPicks.length} picks drafted · Click <strong>Grade in Film Room →</strong>`;
        autoBtn.disabled = true;
        simBtn.disabled = true;
        sendBtn.disabled = false;
      } else {
        const { round, pickInRound } = currentPicker(mockState);
        statusBadge.innerHTML = `<strong style="color:#38bdf8;">ON THE CLOCK:</strong> Round ${round}, Pick ${pickInRound} (${pickTag(round, pickInRound)}) · Slot #${mockState.mySlotIdx + 1} of ${mockState.teamCount}`;
        autoBtn.disabled = false;
        simBtn.disabled = false;
        sendBtn.disabled = mockState.myPicks.length === 0;
      }

      // Render Available Players
      const q = (document.getElementById('mockSearchInput')?.value || '').trim().toLowerCase();
      const filtered = mockState.available.filter(p => {
        if (activePosFilter !== 'ALL' && p.pos !== activePosFilter) return false;
        if (q && !`${p.name} ${p.team} ${p.pos}`.toLowerCase().includes(q)) return false;
        return true;
      }).slice(0, 60);

      const availEl = document.getElementById('mockAvailList');
      availEl.innerHTML = filtered.length
        ? filtered.map(p => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 4px; border-bottom:1px solid rgba(148,163,184,0.14); gap:8px;">
              <div style="font-size:0.82rem;">
                <span style="color:#64748b; display:inline-block; width:26px;">#${p.rank}</span>
                <span style="color:#38bdf8; font-weight:700; display:inline-block; width:36px;">${esc(p.pos)}</span>
                <strong style="color:#f8fafc;">${esc(p.name)}</strong>
                <span style="color:#94a3b8; font-size:0.74rem;">(${esc(p.team)} · ${p.ppg} PPG)</span>
              </div>
              <button type="button" class="mock-draft-pick-btn" data-pid="${esc(p.id)}" ${mockState.done ? 'disabled' : ''} style="padding:4px 10px; font-size:0.75rem; border-radius:6px; border:1px solid #0284c7; background:#0369a1; color:#f8fafc; cursor:pointer; font-weight:600;">Draft</button>
            </div>
          `).join('')
        : '<div class="muted-note">No matching players available.</div>';

      availEl.querySelectorAll('.mock-draft-pick-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const pl = mockState.available.find(x => String(x.id) === btn.dataset.pid);
          if (!pl) return;
          executePick(pl);
          advanceBotsUntilMyTurn();
        });
      });

      // Render Your Roster
      document.getElementById('mockMyRosterTitle').textContent = `Your Drafted Roster (${mockState.myPicks.length}/${mockState.rounds})`;
      const myEl = document.getElementById('mockMyRosterList');
      myEl.innerHTML = mockState.myPicks.length
        ? mockState.myPicks.map(p => `
            <div style="display:flex; justify-content:space-between; padding:6px 4px; border-bottom:1px solid rgba(148,163,184,0.14); font-size:0.83rem;">
              <span><strong style="color:#38bdf8;">${esc(p.pos)}</strong> ${esc(p.name)} <span style="color:#64748b;">(${esc(p.team)})</span></span>
              <span style="color:#94a3b8; font-size:0.76rem;">Pick ${esc(p.pick)}</span>
            </div>
          `).join('')
        : '<div class="muted-note">Draft your first player from the left board!</div>';

      // Render Live Draft Ticker
      const tickEl = document.getElementById('mockTickerList');
      tickEl.innerHTML = mockState.history.slice(0, 60).map(h => `
        <div style="padding:5px 6px; border-bottom:1px solid rgba(148,163,184,0.12); ${h.isMe ? 'background:rgba(34,197,94,0.14); border-left:3px solid #22c55e;' : ''}">
          <strong style="color:${h.isMe ? '#4ade80' : '#94a3b8'};">${esc(h.pick)}</strong>
          <span style="color:#f8fafc;"> ${esc(h.name)}</span>
          <span style="color:#64748b;"> (${esc(h.pos)}, ${esc(h.team)})</span>
          <div style="font-size:0.73rem; color:#94a3b8;">${esc(h.draftedBy)}</div>
        </div>
      `).join('');
    }

    document.getElementById('mockStartBtn').addEventListener('click', async () => {
      statusBadge.textContent = 'Building live 2026 player pool from Sleeper...';
      const teamCount = Number(teamsSel.value || 12);
      const scoring = scoringSel.value || 'PPR';
      const rounds = Number(roundsSel.value || 16);
      const chosenSlot = slotSel.value === 'random' ? Math.floor(Math.random() * teamCount) : (Number(slotSel.value) - 1);
      const pool = await buildPlayerPool(scoring);

      mockState = {
        teamCount,
        scoring,
        rounds,
        totalPicks: teamCount * rounds,
        mySlotIdx: chosenSlot,
        myTeamName: (document.getElementById('teamNameInput')?.value || 'My Mock Team').trim() || 'My Mock Team',
        available: pool,
        botCounts: Array.from({ length: teamCount }, () => ({ QB: 0, RB: 0, WR: 0, TE: 0, K: 0, 'D/ST': 0 })),
        myPicks: [],
        rivalPicks: [],
        history: [],
        pickIndex: 0,
        done: false
      };

      advanceBotsUntilMyTurn();
    });

    document.getElementById('mockAutoPickBtn').addEventListener('click', () => {
      if (!mockState || mockState.done) return;
      const { round } = currentPicker(mockState);
      const auto = botChoosePlayer(mockState, mockState.mySlotIdx, round);
      if (!auto) return;
      executePick(auto);
      advanceBotsUntilMyTurn();
    });

    document.getElementById('mockSimRestBtn').addEventListener('click', () => {
      if (!mockState || mockState.done) return;
      while (!mockState.done) {
        const { round, teamIdx } = currentPicker(mockState);
        const p = botChoosePlayer(mockState, teamIdx, round);
        if (!p) { mockState.done = true; break; }
        executePick(p);
      }
      renderMockUI();
    });

    document.getElementById('mockSendFilmBtn').addEventListener('click', () => {
      if (!mockState || !mockState.myPicks.length) return;
      const draftBox = document.getElementById('draftInput');
      const teamNameEl = document.getElementById('teamNameInput');
      const countEl = document.getElementById('teamCountSelect');
      const scoreEl = document.getElementById('scoringSelect');

      if (teamNameEl) teamNameEl.value = mockState.myTeamName;
      if (countEl) countEl.value = String(mockState.teamCount);
      if (scoreEl) scoreEl.value = mockState.scoring;

      if (draftBox) {
        draftBox.value = JSON.stringify({
          season: getSeason(),
          source: 'Fantasy Fan Turbo Mock Draft Simulator',
          platform: getPlatform(),
          leagueSize: mockState.teamCount,
          scoring: mockState.scoring,
          spatialColumnMatched: true,
          myTeam: {
            teamName: mockState.myTeamName,
            verifiedRosterCount: mockState.myPicks.length,
            autoExtractedRoster: mockState.myPicks.map(p => ({
              pick: p.pick,
              name: p.name,
              pos: p.pos,
              team: p.team
            })),
            smudgedOrUnverifiedCells: []
          },
          otherTeamsDraftedPool: mockState.rivalPicks
        }, null, 2);
      }

      document.querySelector('.tab[data-tab="film"]')?.click();
      document.getElementById('analyzeDraftBtn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  // ===================================================================
  // MODULE 4: WIN-WIN TRADE MATCHMAKER (Phase 3 Complete)
  // ===================================================================
  function initTradeMatchmaker() {
    const created = registerNewTab('trades', 'Trade Finder', `
      <div class="card">
        <div class="row-between" style="margin-bottom:10px; gap:10px; flex-wrap:wrap;">
          <h2 style="margin-bottom:0;">Win-Win Trade Matchmaker</h2>
          <span id="tradeStatusNote" class="muted-note" style="font-size:0.82rem;">Uses live synced League Teams + verified 2026 PPG</span>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:flex-end;">
          <div style="flex:1; min-width:220px;">
            <label for="tradeMyTeamSel" style="font-size:0.78rem; color:#94a3b8;">Your League Team</label>
            <select id="tradeMyTeamSel"><option value="">Sync your league in League &amp; Rules first...</option></select>
          </div>
          <button id="tradeScanBtn" type="button" class="btn-primary" style="flex:0 0 auto;">Scan League for Win-Win Trades</button>
        </div>
      </div>

      <div id="tradeMyProfileCard" class="card hidden"></div>
      <div id="tradeMatchesGrid" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:12px;"></div>

      <div id="tradeAiOutputCard" class="card hidden" style="margin-top:12px;">
        <div class="row-between" style="margin-bottom:8px;">
          <h2 id="tradeAiTitle" style="margin-bottom:0; font-size:0.98rem;">Local AI Trade Breakdown &amp; Pitch</h2>
          <button id="tradeAiCloseBtn" type="button" class="btn-secondary" style="padding:4px 10px; font-size:0.78rem;">Close</button>
        </div>
        <div id="tradeAiBody" class="ai-box" style="white-space:pre-wrap; line-height:1.55;"></div>
      </div>
    `);
    if (!created) return;

    const myTeamSel = document.getElementById('tradeMyTeamSel');
    const statusNote = document.getElementById('tradeStatusNote');
    const profileCard = document.getElementById('tradeMyProfileCard');
    const matchesGrid = document.getElementById('tradeMatchesGrid');
    const aiCard = document.getElementById('tradeAiOutputCard');
    const aiTitle = document.getElementById('tradeAiTitle');
    const aiBody = document.getElementById('tradeAiBody');

    document.getElementById('tradeAiCloseBtn')?.addEventListener('click', () => aiCard.classList.add('hidden'));

    const getSyncedTeams = () => {
      if (Array.isArray(window.espnTeams) && window.espnTeams.length) return window.espnTeams;
      try {
        const cached = JSON.parse(localStorage.getItem('ff_espn_teams') || '[]');
        if (Array.isArray(cached) && cached.length) return cached;
      } catch (_) {}
      return [];
    };

    const populateTeamsDropdown = () => {
      const teams = getSyncedTeams();
      if (!teams.length) return;
      const prev = myTeamSel.value;
      const typed = (document.getElementById('teamNameInput')?.value || '').trim().toLowerCase();
      myTeamSel.innerHTML = teams.map((t, i) => `<option value="${i}">${esc(t.name)}${t.record ? ` (${esc(t.record)})` : ''}</option>`).join('');
      if (prev && teams[Number(prev)]) {
        myTeamSel.value = prev;
      } else if (typed) {
        const idx = teams.findIndex(t => t.name.toLowerCase().includes(typed) || typed.includes(t.name.toLowerCase()));
        if (idx >= 0) myTeamSel.value = String(idx);
      }
    };

    created.btn.addEventListener('click', populateTeamsDropdown);
    setTimeout(populateTeamsDropdown, 1200);

    document.getElementById('tradeScanBtn').addEventListener('click', async () => {
      populateTeamsDropdown();
      const teams = getSyncedTeams();
      if (!teams.length) {
        statusNote.textContent = 'No synced league teams found. Sync your ESPN league in League & Rules first.';
        return;
      }
      const myIdx = Number(myTeamSel.value || 0);
      statusNote.textContent = 'Scoring every roster with verified 2026 Sleeper PPG...';

      const seasonYr = getSeason();
      const scoringFmt = getScoring();
      const platformName = getPlatform();
      const [playersMap, seasonStats] = await Promise.all([getPlayersDirectory(), fetchSeasonStats(seasonYr)]);

      const byNormName = new Map();
      for (const [id, p] of Object.entries(playersMap || {})) {
        if (p?.name) byNormName.set(normName(p.name), { id, ...p });
      }

      const valuePlayer = (p) => {
        const meta = byNormName.get(normName(p.name));
        const st = meta ? seasonStats[meta.id] : null;
        const total = st ? calcFantasyPts(st, p.pos, scoringFmt, platformName) : 0;
        const gp = st ? Number(st.gp || st.gms_active || 0) : 0;
        const ppg = gp > 0 ? Number((total / gp).toFixed(1)) : 0;
        return { ...p, ppg, gp, total: Number(total.toFixed(1)) };
      };

      const CORE_POS = ['QB', 'RB', 'WR', 'TE'];
      const starterNeedCount = { QB: 1, RB: 2, WR: 2, TE: 1 };

      const scoredTeams = teams.map((t, idx) => {
        const allRaw = [...(t.starters || []), ...(t.bench || [])];
        const all = allRaw.map(valuePlayer);
        const byPos = { QB: [], RB: [], WR: [], TE: [] };
        for (const pl of all) {
          if (byPos[pl.pos]) byPos[pl.pos].push(pl);
        }
        const posScore = {};
        for (const pos of CORE_POS) {
          byPos[pos].sort((a, b) => b.ppg - a.ppg);
          const n = starterNeedCount[pos];
          const topStarters = byPos[pos].slice(0, n);
          const depth = byPos[pos][n];
          const starterAvg = topStarters.length ? topStarters.reduce((s, x) => s + x.ppg, 0) / n : 0;
          posScore[pos] = Number((starterAvg + (depth ? depth.ppg * 0.25 : 0)).toFixed(1));
        }
        return { idx, name: t.name, record: t.record || '', byPos, posScore };
      });

      // Compute league average strength per position
      const leagueAvg = {};
      for (const pos of CORE_POS) {
        leagueAvg[pos] = scoredTeams.reduce((s, t) => s + t.posScore[pos], 0) / scoredTeams.length;
      }

      const tagTeam = (t) => {
        const deltas = CORE_POS.map(pos => ({ pos, diff: Number((t.posScore[pos] - leagueAvg[pos]).toFixed(1)) }));
        deltas.sort((a, b) => b.diff - a.diff);
        t.surplus = deltas.filter(d => d.diff >= 0.8).map(d => d.pos);
        t.needs = deltas.filter(d => d.diff <= -0.8).map(d => d.pos);
        if (!t.surplus.length) t.surplus = [deltas[0].pos];
        if (!t.needs.length) t.needs = [deltas[deltas.length - 1].pos];
        t.deltas = Object.fromEntries(deltas.map(d => [d.pos, d.diff]));
      };
      scoredTeams.forEach(tagTeam);

      const me = scoredTeams[myIdx];
      profileCard.classList.remove('hidden');
      profileCard.innerHTML = `
        <h2 style="margin-bottom:8px; font-size:0.98rem;">${esc(me.name)} — Positional Strength vs. League Average (${esc(scoringFmt)})</h2>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:8px;">
          ${CORE_POS.map(pos => {
            const diff = me.deltas[pos];
            const color = diff >= 0.8 ? '#4ade80' : (diff <= -0.8 ? '#f87171' : '#cbd5e1');
            const label = diff >= 0.8 ? 'SURPLUS' : (diff <= -0.8 ? 'NEED' : 'NEUTRAL');
            return `
              <div style="background:rgba(15,23,42,0.75); border:1px solid #334155; border-radius:8px; padding:8px 10px;">
                <div style="font-size:0.75rem; color:#94a3b8;">${pos} · <strong style="color:${color};">${label}</strong></div>
                <div style="font-size:1.02rem; font-weight:700; color:#f8fafc;">${diff >= 0 ? '+' : ''}${diff} vs avg</div>
                <div style="font-size:0.74rem; color:#64748b; margin-top:2px;">Top: ${esc(me.byPos[pos].slice(0, 2).map(x => `${x.name} (${x.ppg})`).join(', ') || 'None')}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;

      // Score every rival for complementary fit & generate concrete 1-for-1 / 2-for-1 packages
      const matches = [];
      for (const rival of scoredTeams) {
        if (rival.idx === me.idx) continue;

        let bestProposal = null;
        for (const mySendPos of me.surplus) {
          for (const myGetPos of me.needs) {
            if (mySendPos === myGetPos) continue;
            // Best complementary fit: rival needs mySendPos AND has surplus at myGetPos
            const fitScore = (rival.deltas[myGetPos] - rival.deltas[mySendPos]) + (me.deltas[mySendPos] - me.deltas[myGetPos]);

            // Candidate tradable players: my depth/starter at mySendPos, rival's starter/depth at myGetPos
            const myPool = me.byPos[mySendPos].filter(p => p.ppg >= 6.5).slice(0, 4);
            const rivalPool = rival.byPos[myGetPos].filter(p => p.ppg >= 7.5).slice(0, 3);

            for (const give of myPool) {
              for (const get of rivalPool) {
                const gap = Math.abs(give.ppg - get.ppg);
                if (gap <= 3.8) {
                  const score = fitScore - gap * 0.6;
                  if (!bestProposal || score > bestProposal.score) {
                    bestProposal = { score, fitScore, type: '1-for-1', give: [give], get: [get], mySendPos, myGetPos, gap: Number(gap.toFixed(1)) };
                  }
                }
              }
            }

            // Also consider 2-for-1 upgrade (my #2/#3 piece + sweetener for rival's top piece at myGetPos)
            const targetStar = rivalPool[0];
            if (targetStar && myPool.length >= 2) {
              const p1 = myPool[1] || myPool[0];
              const sweetener = CORE_POS.flatMap(pos => me.byPos[pos].slice(starterNeedCount[pos]))
                .filter(x => x.name !== p1.name && x.ppg >= 5.5 && x.ppg <= 11.5)
                .sort((a, b) => b.ppg - a.ppg)[0];
              if (sweetener) {
                const combinedVal = (p1.ppg + sweetener.ppg * 0.55);
                const gap = Math.abs(combinedVal - targetStar.ppg);
                if (gap <= 3.2) {
                  const score = fitScore - gap * 0.5 - 0.5;
                  if (!bestProposal || score > bestProposal.score) {
                    bestProposal = { score, fitScore, type: '2-for-1', give: [p1, sweetener], get: [targetStar], mySendPos, myGetPos, gap: Number(gap.toFixed(1)) };
                  }
                }
              }
            }
          }
        }

        if (bestProposal) {
          matches.push({ rival, proposal: bestProposal });
        }
      }

      matches.sort((a, b) => b.proposal.score - a.proposal.score);
      const topMatches = matches.slice(0, 6);

      statusNote.textContent = `Found ${topMatches.length} realistic trade partner(s) across ${teams.length} league teams.`;

      if (!topMatches.length) {
        matchesGrid.innerHTML = '<div class="card muted-note">No close PPG-balanced matches found right now. Try syncing fresh rosters or checking another team.</div>';
        return;
      }

      matchesGrid.innerHTML = topMatches.map((m, i) => {
        const p = m.proposal;
        const giveStr = p.give.map(x => `<strong>${esc(x.pos)}</strong> ${esc(x.name)} (${x.ppg} PPG)`).join('<br>+ ');
        const getStr = p.get.map(x => `<strong>${esc(x.pos)}</strong> ${esc(x.name)} (${x.ppg} PPG)`).join('<br>+ ');
        return `
          <div class="card" style="margin-bottom:0; display:flex; flex-direction:column; justify-content:space-between;">
            <div>
              <div class="row-between" style="margin-bottom:8px; border-bottom:1px solid rgba(148,163,184,0.16); padding-bottom:6px;">
                <strong style="color:#f8fafc; font-size:0.96rem;">${esc(m.rival.name)}</strong>
                <span style="font-size:0.75rem; color:#38bdf8; font-weight:700;">${esc(p.type)} · ${esc(m.rival.record || 'League Rival')}</span>
              </div>
              <div style="font-size:0.77rem; color:#94a3b8; margin-bottom:8px;">
                Fit: You send <strong style="color:#4ade80;">${esc(p.mySendPos)} surplus</strong> → You upgrade <strong style="color:#f87171;">${esc(p.myGetPos)} need</strong>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px;">
                <div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:8px; padding:8px; font-size:0.8rem;">
                  <div style="font-size:0.7rem; color:#f87171; text-transform:uppercase; margin-bottom:4px;">You Send</div>
                  ${giveStr}
                </div>
                <div style="background:rgba(34,197,94,0.1); border:1px solid rgba(34,197,94,0.3); border-radius:8px; padding:8px; font-size:0.8rem;">
                  <div style="font-size:0.7rem; color:#4ade80; text-transform:uppercase; margin-bottom:4px;">You Receive</div>
                  ${getStr}
                </div>
              </div>
            </div>
            <button type="button" class="btn-secondary ff-trade-ai-btn" data-midx="${i}" style="width:100%; font-size:0.8rem;">Ask Local Ollama to Critique &amp; Write Pitch</button>
          </div>
        `;
      }).join('');

      matchesGrid.querySelectorAll('.ff-trade-ai-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const item = topMatches[Number(btn.dataset.midx)];
          if (!item) return;
          const p = item.proposal;
          aiCard.classList.remove('hidden');
          aiTitle.textContent = `AI Trade Pitch: ${me.name} ⇄ ${item.rival.name}`;
          aiBody.textContent = 'Connecting to local Ollama (gemma3:4b)...';
          aiCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

          const giveTxt = p.give.map(x => `${x.name} (${x.pos}, ${x.nflTeam}, ${x.ppg} PPG across ${x.gp} GP)`).join(' + ');
          const getTxt = p.get.map(x => `${x.name} (${x.pos}, ${x.nflTeam}, ${x.ppg} PPG across ${x.gp} GP)`).join(' + ');
          const prompt =
            `League Format: ${platformName} ${scoringFmt} (${seasonYr} season).\n` +
            `MY TEAM (${me.name}): Surplus=${me.surplus.join('/')}, Needs=${me.needs.join('/')}\n` +
            `RIVAL TEAM (${item.rival.name}): Surplus=${item.rival.surplus.join('/')}, Needs=${item.rival.needs.join('/')}\n\n` +
            `PROPOSED ${p.type} TRADE:\n` +
            `- I send: ${giveTxt}\n` +
            `- I receive: ${getTxt}\n\n` +
            `Provide:\n` +
            `1. **Fairness Verdict** (Fair / Slightly Favors Me / Slightly Favors Rival — 2 sentences citing the exact PPG above)\n` +
            `2. **Why Both Teams Say Yes** (2 quick bullets)\n` +
            `3. **Ready-to-Send Text Message Pitch** (short, casual 2-sentence DM I can send to ${item.rival.name})`;

          try {
            await streamLocalOllama([
              { role: 'system', content: 'You are a concise, realistic Fantasy Football GM. Use ONLY the exact player names and 2026 PPG numbers provided. Do not invent players or stats. Keep under 220 words.' },
              { role: 'user', content: prompt }
            ], (live) => { aiBody.textContent = live; });
          } catch (err) {
            aiBody.textContent = `Error: ${err.message}`;
          }
        });
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initInjuryInspectorEnricher();
    initFilmRoomStatsTable();
    initMockDraftSimulator();
    initTradeMatchmaker();
  });
})();