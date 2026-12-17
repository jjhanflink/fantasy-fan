(() => {
  'use strict';

  const ABBR_NORM = { WSH: 'WAS', JAC: 'JAX', LA: 'LAR', STL: 'LAR', SD: 'LAC', OAK: 'LV' };
  const normAbbr = (a) => {
    const up = String(a || '').toUpperCase().trim();
    return ABBR_NORM[up] || up;
  };

  const TEAM_NAMES = {
    ARI: 'Cardinals', ATL: 'Falcons', BAL: 'Ravens', BUF: 'Bills',
    CAR: 'Panthers', CHI: 'Bears', CIN: 'Bengals', CLE: 'Browns',
    DAL: 'Cowboys', DEN: 'Broncos', DET: 'Lions', GB: 'Packers',
    HOU: 'Texans', IND: 'Colts', JAX: 'Jaguars', KC: 'Chiefs',
    LV: 'Raiders', LAC: 'Chargers', LAR: 'Rams', MIA: 'Dolphins',
    MIN: 'Vikings', NE: 'Patriots', NO: 'Saints', NYG: 'Giants',
    NYJ: 'Jets', PHI: 'Eagles', PIT: 'Steelers', SF: '49ers',
    SEA: 'Seahawks', TB: 'Buccaneers', TEN: 'Titans', WAS: 'Commanders'
  };

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const getSeason = () => (typeof activeSeason !== 'undefined' && activeSeason) ? String(activeSeason) : '2026';
  const getPlatform = () => localStorage.getItem('ff_platform') || 'ESPN';

  const getTakenMap = () => {
    if (window.espnTakenMap && Object.keys(window.espnTakenMap).length > 0) return window.espnTakenMap;
    try {
      return JSON.parse(localStorage.getItem('ff_espn_taken') || '{}');
    } catch (_) {
      return {};
    }
  };

  const findDstOwner = (abbr) => {
    const taken = getTakenMap();
    const nick = (TEAM_NAMES[abbr] || '').toLowerCase();
    if (!nick) return '';
    return taken[`${nick} d/st`] || taken[nick] || taken[`${abbr.toLowerCase()} d/st`] || '';
  };

  function scoreDstAllowed(pa, ya, rawDst, platformName) {
    let pts = 0;
    if (platformName === 'Sleeper') {
      pts += pa === 0 ? 10 : pa <= 6 ? 7 : pa <= 13 ? 4 : pa <= 20 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : -4;
    } else {
      pts += pa === 0 ? 5 : pa <= 6 ? 4 : pa <= 13 ? 3 : pa <= 17 ? 1 : pa <= 27 ? 0 : pa <= 34 ? -1 : pa <= 45 ? -3 : -5;
      if (ya != null) {
        pts += ya < 100 ? 5 : ya < 200 ? 3 : ya < 300 ? 2 : ya < 350 ? 0 : ya < 400 ? -1 : ya < 450 ? -3 : ya < 500 ? -5 : ya < 550 ? -6 : -7;
      }
    }
    const sacks = Number(rawDst?.sack || 0);
    const ints = Number(rawDst?.int || 0);
    const fums = Number(rawDst?.fum_rec || 0);
    const safes = Number(rawDst?.safe || 0);
    const blks = Number(rawDst?.blk_kick || 0);
    const tds = Math.max(Number(rawDst?.def_td || 0) + Number(rawDst?.st_td || 0), Number(rawDst?.def_st_td || 0));
    pts += sacks + ints * 2 + fums * 2 + safes * 2 + blks * 2 + tds * 6;
    return Number(pts.toFixed(1));
  }

  function tierForRank(rank) {
    if (rank <= 6) return { label: 'SMASH', bg: 'rgba(34,197,94,0.2)', color: '#4ade80' };
    if (rank <= 12) return { label: 'SOFT', bg: 'rgba(56,189,248,0.18)', color: '#38bdf8' };
    if (rank <= 22) return { label: 'NEUTRAL', bg: 'rgba(148,163,184,0.16)', color: '#cbd5e1' };
    return { label: 'AVOID', bg: 'rgba(239,68,68,0.2)', color: '#f87171' };
  }

  window.__ffRadarCache = window.__ffRadarCache || {};
  let activeData = null;
  let activeView = 'streamers'; // 'streamers' | 'offenses'
  let selectedWeek = null;
  let selectedTeamAbbr = null;

  async function fetchWeekPair(seasonYr, wk) {
    const sbUrl = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&dates=${encodeURIComponent(seasonYr)}&week=${wk}`;
    const sbPromise = fetch(sbUrl).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const slPromise = (typeof getSleeperWeekStats === 'function')
      ? getSleeperWeekStats(seasonYr, wk).catch(() => ({}))
      : fetch(`https://api.sleeper.app/v1/stats/nfl/regular/${encodeURIComponent(seasonYr)}/${wk}`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
    const [sb, sl] = await Promise.all([sbPromise, slPromise]);
    return { wk, sb, sl: sl || {} };
  }

  async function loadRadarData(force = false) {
    const seasonYr = getSeason();
    const platformName = getPlatform();
    const cacheKey = `${seasonYr}_${platformName}`;
    if (!force && window.__ffRadarCache[cacheKey]) return window.__ffRadarCache[cacheKey];

    const tasks = [];
    for (let wk = 1; wk <= 18; wk++) {
      tasks.push(fetchWeekPair(seasonYr, wk));
    }
    const weeks = await Promise.all(tasks);

    const teams = {};
    Object.keys(TEAM_NAMES).forEach(abbr => {
      teams[abbr] = {
        abbr,
        name: TEAM_NAMES[abbr],
        wins: 0, losses: 0, ties: 0,
        games: [],
        upcoming: {}
      };
    });

    const upcomingByWeek = {};
    let latestPlayedWk = 0;

    for (const { wk, sb, sl } of weeks) {
      const events = sb?.events || [];
      for (const ev of events) {
        const comp = ev?.competitions?.[0];
        const comps = comp?.competitors || [];
        if (comps.length < 2) continue;

        const home = comps.find(c => c.homeAway === 'home') || comps[0];
        const away = comps.find(c => c.homeAway === 'away') || comps[1];
        const hAbbr = normAbbr(home?.team?.abbreviation);
        const aAbbr = normAbbr(away?.team?.abbreviation);
        if (!teams[hAbbr] || !teams[aAbbr]) continue;

        const stType = ev?.status?.type || {};
        const isDone = Boolean(stType.completed || stType.state === 'post');
        const kickDate = ev?.date || '';

        if (!isDone) {
          teams[hAbbr].upcoming[wk] = { opp: aAbbr, home: true, date: kickDate };
          teams[aAbbr].upcoming[wk] = { opp: hAbbr, home: false, date: kickDate };
          if (!upcomingByWeek[wk]) upcomingByWeek[wk] = [];
          upcomingByWeek[wk].push({ dst: hAbbr, opp: aAbbr, home: true, date: kickDate });
          upcomingByWeek[wk].push({ dst: aAbbr, opp: hAbbr, home: false, date: kickDate });
          continue;
        }

        if (wk > latestPlayedWk) latestPlayedWk = wk;
        const hScore = Number(home.score || 0);
        const aScore = Number(away.score || 0);

        if (hScore > aScore) { teams[hAbbr].wins++; teams[aAbbr].losses++; }
        else if (aScore > hScore) { teams[aAbbr].wins++; teams[hAbbr].losses++; }
        else { teams[hAbbr].ties++; teams[aAbbr].ties++; }

        // Home offense faced Away D/ST (and vice-versa)
        const pushOffGame = (offAbbr, oppAbbr, offScore, oppScore, isHome) => {
          const oppDstRaw = sl[oppAbbr] || {};
          const pa = oppDstRaw.pts_allow != null ? Number(oppDstRaw.pts_allow) : offScore;
          const ya = oppDstRaw.yds_allow != null ? Number(oppDstRaw.yds_allow) : null;
          const sacks = Number(oppDstRaw.sack || 0);
          const ints = Number(oppDstRaw.int || 0);
          const fums = Number(oppDstRaw.fum_rec || 0);
          const dstTds = Math.max(Number(oppDstRaw.def_td || 0) + Number(oppDstRaw.st_td || 0), Number(oppDstRaw.def_st_td || 0));
          const dstPts = scoreDstAllowed(pa, ya, oppDstRaw, platformName);

          teams[offAbbr].games.push({
            wk, opp: oppAbbr, home: isHome,
            offScore, oppScore, pa, ya, sacks,
            ints, fums, turnovers: ints + fums,
            dstTds, dstPts
          });
        };

        pushOffGame(hAbbr, aAbbr, hScore, aScore, true);
        pushOffGame(aAbbr, hAbbr, aScore, hScore, false);
      }
    }

    const rankings = Object.values(teams).map(t => {
      t.games.sort((a, b) => a.wk - b.wk);
      const gp = t.games.length;
      const sum = (fn) => t.games.reduce((acc, g) => acc + fn(g), 0);
      const avgDstPts = gp ? sum(g => g.dstPts) / gp : 0;
      const last4 = t.games.slice(-4);
      const l4DstPts = last4.length ? last4.reduce((a, g) => a + g.dstPts, 0) / last4.length : avgDstPts;
      const yaGames = t.games.filter(g => g.ya != null);
      const avgYds = yaGames.length ? yaGames.reduce((a, g) => a + g.ya, 0) / yaGames.length : null;
      const totalTo = sum(g => g.turnovers);
      const totalSacks = sum(g => g.sacks);
      const winPct = gp ? (t.wins + t.ties * 0.5) / gp : 0.5;
      return {
        ...t,
        gp,
        record: `${t.wins}-${t.losses}${t.ties ? '-' + t.ties : ''}`,
        winPct,
        avgDstPts: Number(avgDstPts.toFixed(1)),
        l4DstPts: Number(l4DstPts.toFixed(1)),
        offPpg: Number((gp ? sum(g => g.offScore) / gp : 0).toFixed(1)),
        avgYds: avgYds != null ? Number(avgYds.toFixed(0)) : null,
        sacksPg: Number((gp ? totalSacks / gp : 0).toFixed(1)),
        toPg: Number((gp ? totalTo / gp : 0).toFixed(1)),
        totalTo,
        totalSacks
      };
    });

    rankings.sort((a, b) => b.avgDstPts - a.avgDstPts);
    rankings.forEach((t, idx) => {
      t.rank = idx + 1;
      t.tier = tierForRank(t.rank);
      t.isTrap = t.gp >= 4 && t.winPct < 0.35 && t.rank >= 17;
      t.isSneakySoft = t.gp >= 4 && t.winPct >= 0.4 && t.rank <= 10;
    });

    const byAbbr = Object.fromEntries(rankings.map(r => [r.abbr, r]));
    const upcomingWeeks = Object.keys(upcomingByWeek).map(Number).sort((a, b) => a - b);

    const payload = { seasonYr, platformName, latestPlayedWk, rankings, byAbbr, upcomingByWeek, upcomingWeeks };
    window.__ffRadarCache[cacheKey] = payload;
    return payload;
  }

  function injectRadarTab() {
    const nav = document.querySelector('nav.tabs');
    const main = document.querySelector('main');
    if (!nav || !main || document.getElementById('tab-radar')) return;

    const btn = document.createElement('button');
    btn.className = 'tab';
    btn.dataset.tab = 'radar';
    btn.textContent = 'D/ST Radar';
    const rulesBtn = nav.querySelector('[data-tab="rules"]');
    if (rulesBtn) nav.insertBefore(btn, rulesBtn);
    else nav.appendChild(btn);

    const section = document.createElement('section');
    section.id = 'tab-radar';
    section.className = 'panel';
    section.innerHTML = `
      <div class="card">
        <div class="row-between" style="gap:10px; flex-wrap:wrap; margin-bottom:10px;">
          <div>
            <h2 style="margin-bottom:2px;">Offense Softness &amp; D/ST Matchup Radar</h2>
            <small id="radarStatusNote" class="muted-note">Ranks every NFL offense by D/ST fantasy points allowed — separates true soft matchups from bad-record traps.</small>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <button id="radarRefreshBtn" type="button" class="btn-secondary" style="padding:6px 12px; font-size:0.8rem;">Refresh Data</button>
          </div>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; justify-content:space-between;">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button id="radarViewStreamBtn" type="button" style="padding:6px 12px; font-size:0.82rem; border-radius:6px; border:1px solid #0284c7; background:#0369a1; color:#f8fafc; font-weight:600; cursor:pointer;">Weekly D/ST Streamers</button>
            <button id="radarViewOffBtn" type="button" style="padding:6px 12px; font-size:0.82rem; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#cbd5e1; font-weight:600; cursor:pointer;">32 Offenses Ranked</button>
          </div>

          <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <div id="radarWeekWrap" style="display:flex; align-items:center; gap:6px;">
              <label for="radarWeekSel" style="font-size:0.78rem; color:#94a3b8; margin:0;">Week:</label>
              <select id="radarWeekSel" style="padding:5px 8px; font-size:0.8rem;"></select>
            </div>
            <label id="radarFaWrap" style="font-size:0.8rem; color:#cbd5e1; display:flex; align-items:center; gap:5px; cursor:pointer; margin:0;">
              <input id="radarFaOnly" type="checkbox" />
              Free agents only
            </label>
            <input id="radarSearchInput" type="text" placeholder="Filter team (e.g. PHI, TEN)..." style="max-width:190px; padding:5px 9px; font-size:0.8rem;" />
          </div>
        </div>
      </div>

      <div id="radarAiBar" class="card" style="display:none; padding:10px 14px;">
        <div class="row-between" style="gap:8px; flex-wrap:wrap;">
          <span style="font-size:0.83rem; color:#cbd5e1;">Want a quick start/sit pick from the top matchups above?</span>
          <button id="radarAskAiBtn" type="button" class="btn-primary" style="padding:6px 12px; font-size:0.8rem;">Ask Local Ollama for Best Streamer</button>
        </div>
        <div id="radarAiOutput" class="ai-box hidden" style="margin-top:10px; white-space:pre-wrap; line-height:1.5;"></div>
      </div>

      <div id="radarDetailCard" class="card hidden"></div>

      <div class="card" style="overflow-x:auto;">
        <div id="radarContent"><div class="muted-note">Open this tab to load live 2026 NFL offense &amp; matchup data...</div></div>
      </div>
    `;
    main.appendChild(section);

    btn.addEventListener('click', async () => {
      document.querySelectorAll('.tab, .panel').forEach(el => el.classList.remove('active'));
      btn.classList.add('active');
      section.classList.add('active');
      await ensureLoadedAndRender(false);
    });

    document.getElementById('radarRefreshBtn').addEventListener('click', () => ensureLoadedAndRender(true));
    document.getElementById('radarViewStreamBtn').addEventListener('click', () => {
      activeView = 'streamers';
      updateViewButtons();
      renderActiveView();
    });
    document.getElementById('radarViewOffBtn').addEventListener('click', () => {
      activeView = 'offenses';
      updateViewButtons();
      renderActiveView();
    });
    document.getElementById('radarWeekSel').addEventListener('change', (e) => {
      selectedWeek = Number(e.target.value);
      renderActiveView();
    });
    document.getElementById('radarFaOnly').addEventListener('change', renderActiveView);
    document.getElementById('radarSearchInput').addEventListener('input', renderActiveView);
    document.getElementById('radarAskAiBtn').addEventListener('click', askOllamaForStreamer);
  }

  function updateViewButtons() {
    const sBtn = document.getElementById('radarViewStreamBtn');
    const oBtn = document.getElementById('radarViewOffBtn');
    const wkWrap = document.getElementById('radarWeekWrap');
    const faWrap = document.getElementById('radarFaWrap');
    const aiBar = document.getElementById('radarAiBar');
    if (activeView === 'streamers') {
      sBtn.style.background = '#0369a1'; sBtn.style.borderColor = '#0284c7'; sBtn.style.color = '#f8fafc';
      oBtn.style.background = '#0f172a'; oBtn.style.borderColor = '#334155'; oBtn.style.color = '#cbd5e1';
      wkWrap.style.display = 'flex';
      faWrap.style.display = 'flex';
      if (aiBar && activeData) aiBar.style.display = 'block';
    } else {
      oBtn.style.background = '#0369a1'; oBtn.style.borderColor = '#0284c7'; oBtn.style.color = '#f8fafc';
      sBtn.style.background = '#0f172a'; sBtn.style.borderColor = '#334155'; sBtn.style.color = '#cbd5e1';
      wkWrap.style.display = 'none';
      faWrap.style.display = 'none';
      if (aiBar) aiBar.style.display = 'none';
    }
  }

  async function ensureLoadedAndRender(force) {
    const status = document.getElementById('radarStatusNote');
    const content = document.getElementById('radarContent');
    status.textContent = 'Syncing completed NFL games (ESPN) + opposing D/ST stats (Sleeper)...';
    content.innerHTML = '<div class="muted-note">Loading all 32 teams (Weeks 1–18)...</div>';
    try {
      activeData = await loadRadarData(force);
      const wkSel = document.getElementById('radarWeekSel');
      const wks = activeData.upcomingWeeks;
      if (wks.length) {
        wkSel.innerHTML = wks.map(w => `<option value="${w}">Week ${w}</option>`).join('');
        if (!selectedWeek || !wks.includes(selectedWeek)) selectedWeek = wks[0];
        wkSel.value = String(selectedWeek);
      } else {
        wkSel.innerHTML = '<option value="">No upcoming</option>';
        activeView = 'offenses';
      }
      status.textContent = `Loaded ${activeData.seasonYr} Weeks 1–${activeData.latestPlayedWk} · Scored with ${activeData.platformName} D/ST rules (${activeData.platformName === 'ESPN' ? 'PA + YA stacked' : '7-band PA'}). Click any offense row for game logs.`;
      updateViewButtons();
      renderActiveView();
    } catch (err) {
      status.textContent = `Could not load matchup radar: ${err.message}`;
      content.innerHTML = '<div class="muted-note">Check connection and click Refresh Data.</div>';
    }
  }

  function renderTeamDetail(abbr) {
    const card = document.getElementById('radarDetailCard');
    if (!card || !activeData || !activeData.byAbbr[abbr]) return;
    selectedTeamAbbr = abbr;
    const t = activeData.byAbbr[abbr];

    const trapHtml = t.isTrap
      ? `<span style="font-size:0.74rem; padding:2px 7px; border-radius:999px; background:rgba(245,158,11,0.2); color:#fbbf24; font-weight:700;">TRAP: Bad record (${esc(t.record)}), safer offense</span>`
      : (t.isSneakySoft ? `<span style="font-size:0.74rem; padding:2px 7px; border-radius:999px; background:rgba(34,197,94,0.2); color:#4ade80; font-weight:700;">SNEAKY SOFT TARGET</span>` : '');

    const upRows = Object.entries(t.upcoming).sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([w, info]) => `<span style="padding:3px 8px; border:1px solid #334155; border-radius:6px; font-size:0.76rem; background:#0f172a;">Wk ${w}: ${info.home ? 'vs' : '@'} ${esc(info.opp)}</span>`).join(' ');

    card.classList.remove('hidden');
    card.innerHTML = `
      <div class="row-between" style="gap:8px; flex-wrap:wrap; margin-bottom:8px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <h2 style="margin:0; font-size:1.02rem;">${esc(t.name)} Offense (${esc(t.abbr)} · ${esc(t.record)}) — #${t.rank} Softest D/ST Matchup</h2>
          <span style="font-size:0.72rem; padding:2px 7px; border-radius:999px; background:${t.tier.bg}; color:${t.tier.color}; font-weight:700;">${t.tier.label}</span>
          ${trapHtml}
        </div>
        <button id="radarCloseDetailBtn" type="button" class="btn-secondary" style="padding:4px 10px; font-size:0.78rem;">Close</button>
      </div>
      <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:0.82rem; color:#cbd5e1; margin-bottom:8px;">
        <span><strong>D/ST Pts Allowed/G:</strong> <span style="color:${t.tier.color}; font-weight:700;">${t.avgDstPts}</span></span>
        <span><strong>Last 4G:</strong> ${t.l4DstPts}</span>
        <span><strong>Off PPG:</strong> ${t.offPpg}</span>
        <span><strong>Yds/G:</strong> ${t.avgYds ?? '—'}</span>
        <span><strong>Sacks Allowed:</strong> ${t.totalSacks} (${t.sacksPg}/g)</span>
        <span><strong>Turnovers:</strong> ${t.totalTo} (${t.toPg}/g)</span>
      </div>
      ${upRows ? `<div style="margin-bottom:8px; display:flex; gap:6px; flex-wrap:wrap; align-items:center;"><span style="font-size:0.76rem; color:#94a3b8;">Remaining vs:</span>${upRows}</div>` : ''}
      <div style="overflow-x:auto;">
        <table class="gamelog-table" style="width:100%; font-size:0.79rem;">
          <thead>
            <tr><th>Wk</th><th>Opp D/ST</th><th>Result</th><th>Off Yds</th><th>Sacks</th><th>INT / FL</th><th>Def/ST TDs</th><th>D/ST Pts Allowed</th></tr>
          </thead>
          <tbody>
            ${t.games.map(g => {
              const resStr = g.offScore > g.oppScore ? `W ${g.offScore}-${g.oppScore}` : (g.offScore < g.oppScore ? `L ${g.offScore}-${g.oppScore}` : `T ${g.offScore}-${g.oppScore}`);
              const ptCol = g.dstPts >= 9 ? '#4ade80' : (g.dstPts <= 2 ? '#f87171' : '#f8fafc');
              return `
                <tr>
                  <td>Wk ${g.wk}</td>
                  <td>${g.home ? 'vs' : '@'} ${esc(g.opp)} D/ST</td>
                  <td>${esc(resStr)}</td>
                  <td>${g.ya ?? '—'}</td>
                  <td>${g.sacks}</td>
                  <td>${g.ints} / ${g.fums}</td>
                  <td>${g.dstTds}</td>
                  <td style="color:${ptCol}; font-weight:700;">${g.dstPts.toFixed(1)}</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
    document.getElementById('radarCloseDetailBtn').addEventListener('click', () => {
      selectedTeamAbbr = null;
      card.classList.add('hidden');
    });
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderActiveView() {
    if (!activeData) return;
    const content = document.getElementById('radarContent');
    const q = (document.getElementById('radarSearchInput')?.value || '').trim().toLowerCase();
    const faOnly = document.getElementById('radarFaOnly')?.checked || false;

    if (activeView === 'streamers' && selectedWeek && activeData.upcomingByWeek[selectedWeek]) {
      const matchups = activeData.upcomingByWeek[selectedWeek].map(m => {
        const oppOff = activeData.byAbbr[m.opp];
        const owner = findDstOwner(m.dst);
        const dstName = `${TEAM_NAMES[m.dst] || m.dst} D/ST`;
        return { ...m, dstName, oppOff, owner, isFa: !owner };
      }).filter(m => {
        if (faOnly && !m.isFa) return false;
        if (q) {
          const hay = `${m.dst} ${m.dstName} ${m.opp} ${m.oppOff?.name || ''} ${m.owner}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }).sort((a, b) => (b.oppOff?.avgDstPts || 0) - (a.oppOff?.avgDstPts || 0));

      content.innerHTML = matchups.length ? `
        <table class="gamelog-table" style="width:100%; font-size:0.82rem;">
          <thead>
            <tr>
              <th>#</th><th>D/ST to Play (Week ${selectedWeek})</th><th>League Status</th><th>Facing Offense (Rec)</th>
              <th>Tier</th><th>Opp D/ST Pts/G</th><th>L4 Trend</th><th>Opp Yds/G</th><th>Sacks/G</th><th>TO/G</th>
            </tr>
          </thead>
          <tbody>
            ${matchups.map((m, i) => {
              const o = m.oppOff;
              const statusBadge = m.isFa
                ? '<span style="color:#4ade80; font-weight:700; font-size:0.75rem;">FREE AGENT</span>'
                : `<span style="color:#94a3b8; font-size:0.75rem;">TAKEN (${esc(m.owner)})</span>`;
              const trapBadge = o.isTrap ? ' <span title="Bad team record, but offense limits turnovers &amp; scores decent points" style="color:#fbbf24; font-size:0.72rem; font-weight:700;">[TRAP]</span>' : '';
              return `
                <tr data-off-abbr="${esc(o.abbr)}" style="cursor:pointer;">
                  <td style="color:#64748b;">${i + 1}</td>
                  <td><strong style="color:#f8fafc;">${esc(m.dstName)}</strong> <span style="color:#64748b;">(${m.home ? 'vs' : '@'} ${esc(o.abbr)})</span></td>
                  <td>${statusBadge}</td>
                  <td>${esc(o.name)} (${esc(o.record)})${trapBadge}</td>
                  <td><span style="padding:2px 6px; border-radius:999px; font-size:0.71rem; font-weight:700; background:${o.tier.bg}; color:${o.tier.color};">${o.tier.label}</span></td>
                  <td style="color:${o.tier.color}; font-weight:700;">${o.avgDstPts}</td>
                  <td>${o.l4DstPts}</td>
                  <td>${o.avgYds ?? '—'}</td>
                  <td>${o.sacksPg}</td>
                  <td>${o.toPg}</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      ` : '<div class="muted-note">No D/ST matchups match those filters (try unchecking Free agents only).</div>';

      content.querySelectorAll('tr[data-off-abbr]').forEach(tr => {
        tr.addEventListener('click', () => renderTeamDetail(tr.dataset.offAbbr));
      });
      return;
    }

    // 32 Offenses Ranked view
    const list = activeData.rankings.filter(t => {
      if (!q) return true;
      return `${t.abbr} ${t.name} ${t.record}`.toLowerCase().includes(q);
    });

    content.innerHTML = list.length ? `
      <table class="gamelog-table" style="width:100%; font-size:0.82rem;">
        <thead>
          <tr>
            <th>Soft #</th><th>Offense (Record)</th><th>Tier</th><th>D/ST Pts/G</th>
            <th>L4 Trend</th><th>Off PPG</th><th>Yds/G</th><th>Sacks/G</th><th>TO/G</th><th>Next Game</th>
          </tr>
        </thead>
        <tbody>
          ${list.map(t => {
            const nextWk = Object.keys(t.upcoming).map(Number).sort((a, b) => a - b)[0];
            const nextInfo = nextWk ? `Wk ${nextWk}: ${t.upcoming[nextWk].home ? 'vs' : '@'} ${t.upcoming[nextWk].opp}` : 'Done';
            const badge = t.isTrap
              ? ' <span style="padding:1px 6px; border-radius:999px; font-size:0.68rem; font-weight:700; background:rgba(245,158,11,0.2); color:#fbbf24;">TRAP</span>'
              : (t.isSneakySoft ? ' <span style="padding:1px 6px; border-radius:999px; font-size:0.68rem; font-weight:700; background:rgba(34,197,94,0.18); color:#4ade80;">SOFT TARGET</span>' : '');
            return `
              <tr data-off-abbr="${esc(t.abbr)}" style="cursor:pointer;">
                <td style="color:#64748b; font-weight:700;">#${t.rank}</td>
                <td><strong style="color:#f8fafc;">${esc(t.name)}</strong> <span style="color:#94a3b8;">(${esc(t.abbr)} · ${esc(t.record)})</span>${badge}</td>
                <td><span style="padding:2px 6px; border-radius:999px; font-size:0.71rem; font-weight:700; background:${t.tier.bg}; color:${t.tier.color};">${t.tier.label}</span></td>
                <td style="color:${t.tier.color}; font-weight:700;">${t.avgDstPts}</td>
                <td>${t.l4DstPts}</td>
                <td>${t.offPpg}</td>
                <td>${t.avgYds ?? '—'}</td>
                <td>${t.sacksPg}</td>
                <td>${t.toPg}</td>
                <td style="color:#94a3b8; font-size:0.77rem;">${esc(nextInfo)}</td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>
    ` : '<div class="muted-note">No teams match that filter.</div>';

    content.querySelectorAll('tr[data-off-abbr]').forEach(tr => {
      tr.addEventListener('click', () => renderTeamDetail(tr.dataset.offAbbr));
    });
  }

  async function askOllamaForStreamer() {
    const out = document.getElementById('radarAiOutput');
    if (!out || !activeData || !selectedWeek) return;
    const matchups = (activeData.upcomingByWeek[selectedWeek] || [])
      .map(m => ({ ...m, dstName: `${TEAM_NAMES[m.dst] || m.dst} D/ST`, oppOff: activeData.byAbbr[m.opp], isFa: !findDstOwner(m.dst) }))
      .filter(m => !document.getElementById('radarFaOnly')?.checked || m.isFa)
      .sort((a, b) => (b.oppOff?.avgDstPts || 0) - (a.oppOff?.avgDstPts || 0))
      .slice(0, 8);

    if (!matchups.length) {
      out.classList.remove('hidden');
      out.textContent = 'No matchups to evaluate right now.';
      return;
    }

    out.classList.remove('hidden');
    out.textContent = 'Asking local Ollama (gemma3:4b)...';

    const lines = matchups.map((m, i) => {
      const o = m.oppOff;
      return `${i + 1}. ${m.dstName} (${m.isFa ? 'FREE AGENT' : 'TAKEN'}) ${m.home ? 'vs' : '@'} ${o.name} (${o.record}) — Opp allows ${o.avgDstPts} D/ST FPts/G (L4: ${o.l4DstPts}), ${o.offPpg} Off PPG, ${o.avgYds ?? '?'} Yds/G, ${o.sacksPg} sacks/g, ${o.toPg} TO/g${o.isTrap ? ' [TRAP]' : ''}`;
    }).join('\n');

    const model = document.getElementById('modelSelect')?.value || localStorage.getItem('ff_model') || 'gemma3:4b';
    try {
      const res = await fetch('http://localhost:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: true,
          options: { num_ctx: 16384, temperature: 0.15, num_predict: 500 },
          messages: [
            { role: 'system', content: 'You are a concise Fantasy Football D/ST streaming analyst. Recommend strictly from the listed defenses and cite ONLY the exact numbers given. Keep under 160 words.' },
            { role: 'user', content: `Week ${selectedWeek} ${activeData.platformName} D/ST top matchups:\n${lines}\n\nPick the #1 Start, #1 Pivot, and 1 Trap team to avoid.` }
          ]
        })
      });
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '', full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const ln of parts) {
          if (!ln.trim()) continue;
          const obj = JSON.parse(ln);
          if (obj.message?.content) {
            full += obj.message.content;
            out.textContent = full;
          }
        }
      }
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
    }
  }

  document.addEventListener('DOMContentLoaded', injectRadarTab);
})();