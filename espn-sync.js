window.espnTakenMap = window.espnTakenMap || {};
window.espnRecentMoves = window.espnRecentMoves || [];
window.espnTeams = window.espnTeams || [];
window.espnFreeAgents = window.espnFreeAgents || [];

let trendObserver = null;
let isUpdatingChips = false;

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function initPrivateEspnInputs() {
  const lidEl = document.getElementById('leagueIdInput');
  const swidEl = document.getElementById('settingsEspnSwid');
  const s2El = document.getElementById('settingsEspnS2');

  if (lidEl && localStorage.getItem('ff_espn_league_id')) {
    lidEl.value = localStorage.getItem('ff_espn_league_id');
  }
  if (swidEl && localStorage.getItem('ff_espn_swid')) {
    swidEl.value = localStorage.getItem('ff_espn_swid');
  }
  if (s2El && localStorage.getItem('ff_espn_s2')) {
    s2El.value = localStorage.getItem('ff_espn_s2');
  }

  document.getElementById('settingsSaveEspnBtn')?.addEventListener('click', async () => {
    const lid = lidEl?.value?.trim() || '2103759408';
    const swid = swidEl?.value?.trim() || '';
    const s2 = s2El?.value?.trim() || '';
    const statusEl = document.getElementById('settingsEspnStatus');

    localStorage.setItem('ff_espn_league_id', lid);
    if (swid) localStorage.setItem('ff_espn_swid', swid);
    if (s2) localStorage.setItem('ff_espn_s2', s2);

    if (statusEl) statusEl.textContent = 'Syncing private league with ESPN...';
    await runEspnRelaySync(true);
  });

  const hideToggle = document.getElementById('hideTakenToggle');
  if (hideToggle) {
    hideToggle.checked = localStorage.getItem('ff_hide_taken') === '1';
    hideToggle.addEventListener('change', () => {
      localStorage.setItem('ff_hide_taken', hideToggle.checked ? '1' : '0');
      applyHideTakenAndBackfill();
    });
  }

  document.getElementById('teamSearchInput')?.addEventListener('input', () => {
    renderLeagueTeams();
  });
}

async function runEspnRelaySync(forceRefresh = false) {
  const banner = document.getElementById('cookieAlertBanner');
  if (banner) {
    banner.classList.add('hidden');
    banner.style.display = 'none';
  }

  const statusEl = document.getElementById('settingsEspnStatus');
  const activityCard = document.getElementById('waiverActivityCard');
  const activityTitle = document.getElementById('waiverActivityTitle');
  const movesList = document.getElementById('waiverMovesList');

  const lid = (document.getElementById('leagueIdInput')?.value || localStorage.getItem('ff_espn_league_id') || '2103759408').trim();
  const swid = (document.getElementById('settingsEspnSwid')?.value || localStorage.getItem('ff_espn_swid') || '').trim();
  const s2 = (document.getElementById('settingsEspnS2')?.value || localStorage.getItem('ff_espn_s2') || '').trim();

  if (!swid || !s2) {
    if (statusEl) statusEl.textContent = 'Paste your SWID and espn_s2 above and click Save & Sync Private League.';
    return false;
  }

  try {
    const url = `/api/espn?leagueId=${encodeURIComponent(lid)}&season=2026${forceRefresh ? '&t=' + Date.now() : ''}`;
    const res = await fetchWithTimeout(url, {
      cache: 'no-store',
      headers: {
        'X-ESPN-SWID': swid,
        'X-ESPN-S2': s2
      }
    }, 15000);

    const data = await res.json();

    if (!res.ok || !data.ok) {
      if (statusEl) {
        statusEl.textContent = data.error_code === 'COOKIE_EXPIRED'
          ? '⚠️ ESPN cookie expired. Paste fresh SWID / espn_s2 above and click Save & Sync.'
          : `⚠️ Sync error: ${data.error || 'Unknown error'}`;
      }
      return false;
    }

    window.espnTakenMap = data.taken_players || {};
    window.espnRecentMoves = data.recent_moves || [];
    window.espnTeams = data.teams || [];
    window.espnFreeAgents = data.free_agents || [];

    localStorage.setItem('ff_espn_taken', JSON.stringify(window.espnTakenMap));
    localStorage.setItem('ff_espn_moves', JSON.stringify(window.espnRecentMoves));
    localStorage.setItem('ff_espn_teams', JSON.stringify(window.espnTeams));
    localStorage.setItem('ff_espn_free_agents', JSON.stringify(window.espnFreeAgents));

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const summary = `${data.league_name || 'ESPN League'} synced (${timeStr}) · ${Object.keys(window.espnTakenMap).length} rostered`;

    const dbStatus = document.getElementById('dbStatus');
    if (dbStatus) dbStatus.textContent = summary;
    if (statusEl) statusEl.textContent = `✅ Connected: ${summary}`;

    const teamsTitle = document.getElementById('leagueTeamsTitle');
    if (teamsTitle) teamsTitle.textContent = `${data.league_name || 'League'} · All Teams & Benches (${window.espnTeams.length})`;

    if (activityCard && movesList) {
      activityCard.classList.remove('hidden');
      if (activityTitle) {
        activityTitle.textContent = `${data.league_name || 'League'} · Recent Waiver & Trade Report (${window.espnRecentMoves.length})`;
      }
      movesList.innerHTML = window.espnRecentMoves.length
        ? window.espnRecentMoves.map((m) => `<div style="padding:4px 0; border-bottom:1px solid rgba(148,163,184,0.12);">• ${m.replace(/</g, '&lt;')}</div>`).join('')
        : 'No recent waiver transactions posted yet.';
    }

    withObserverPaused(() => {
      document.querySelectorAll('#trendingList .chip').forEach(c => {
        if (c.classList.contains('espn-fa-backfill')) c.remove();
        else delete c.dataset.espnTagged;
      });
    });

    decorateChipsWithOwnership();
    renderLeagueTeams();
    return true;
  } catch (err) {
    if (statusEl) statusEl.textContent = `⚠️ Connection error: ${err.message}`;
    restoreFromCache();
    return false;
  }
}

function withObserverPaused(fn) {
  if (isUpdatingChips) return;
  isUpdatingChips = true;
  const trendEl = document.getElementById('trendingList');
  if (trendObserver) trendObserver.disconnect();
  try {
    fn();
  } finally {
    if (trendObserver && trendEl) {
      trendObserver.observe(trendEl, { childList: true });
    }
    isUpdatingChips = false;
  }
}

function restoreFromCache() {
  try {
    const savedTaken = localStorage.getItem('ff_espn_taken');
    const savedTeams = localStorage.getItem('ff_espn_teams');
    const savedFa = localStorage.getItem('ff_espn_free_agents');
    if (savedTaken) window.espnTakenMap = JSON.parse(savedTaken);
    if (savedTeams) window.espnTeams = JSON.parse(savedTeams);
    if (savedFa) window.espnFreeAgents = JSON.parse(savedFa);
    decorateChipsWithOwnership();
    renderLeagueTeams();
  } catch (_) {}
}

function decorateChipsWithOwnership() {
  const taken = window.espnTakenMap || {};
  if (Object.keys(taken).length === 0) return;

  withObserverPaused(() => {
    document.querySelectorAll('#trendingList .chip:not(.espn-fa-backfill)').forEach((chip) => {
      if (chip.dataset.espnTagged === '1') return;
      const raw = chip.textContent || '';
      const match = raw.match(/^([A-Z]+)\s+(.+?)\s+\([A-Z]{2,3}\)/);
      if (!match) return;
      const pos = match[1].trim();
      const playerName = match[2].trim().toLowerCase();

      let owner = taken[playerName];
      if (!owner && pos === 'DEF') {
        const parts = playerName.split(/\s+/);
        const nickname = parts[parts.length - 1];
        owner = taken[nickname] || taken[`${nickname} d/st`];
      }

      chip.dataset.espnTagged = '1';
      chip.dataset.espnPlayer = playerName;
      if (owner) {
        chip.dataset.espnTaken = '1';
        chip.appendChild(document.createTextNode(` · TAKEN (${owner})`));
        chip.style.opacity = '0.58';
      } else {
        chip.dataset.espnTaken = '0';
        chip.appendChild(document.createTextNode(' · FREE AGENT'));
      }
    });
  });

  applyHideTakenAndBackfill();
}

function applyHideTakenAndBackfill() {
  const trendEl = document.getElementById('trendingList');
  if (!trendEl) return;

  const hideTaken = document.getElementById('hideTakenToggle')?.checked || false;

  withObserverPaused(() => {
    trendEl.querySelectorAll('.espn-fa-backfill').forEach(el => el.remove());

    const existingVisibleNames = new Set();
    let visibleCount = 0;

    trendEl.querySelectorAll('.chip').forEach((chip) => {
      const isTaken = chip.dataset.espnTaken === '1';
      if (hideTaken && isTaken) {
        chip.style.display = 'none';
      } else {
        chip.style.display = '';
        visibleCount++;
        if (chip.dataset.espnPlayer) existingVisibleNames.add(chip.dataset.espnPlayer);
      }
    });

    if (hideTaken && Array.isArray(window.espnFreeAgents) && window.espnFreeAgents.length > 0) {
      const targetTotal = 20;
      const needed = Math.max(0, targetTotal - visibleCount);
      let added = 0;

      for (const fa of window.espnFreeAgents) {
        if (added >= needed) break;
        const lower = fa.name.toLowerCase();
        if (existingVisibleNames.has(lower)) continue;
        if (window.espnTakenMap[lower]) continue;

        const chip = document.createElement('span');
        chip.className = 'chip espn-fa-backfill';
        chip.style.cursor = 'pointer';
        chip.style.borderColor = '#22c55e';
        const changeTag = fa.pctChange > 0 ? ` (+${fa.pctChange}%)` : '';
        chip.textContent = `${fa.pos} ${fa.name} (${fa.nflTeam}) · ${fa.pctOwned}% rostered${changeTag} · FREE AGENT`;
        chip.addEventListener('click', () => {
          openEspnFaInspector(fa);
        });
        trendEl.appendChild(chip);
        existingVisibleNames.add(lower);
        added++;
      }
    }
  });
}

function renderLeagueTeams() {
  const grid = document.getElementById('leagueTeamsGrid');
  if (!grid) return;

  const teams = window.espnTeams || [];
  if (!teams.length) return;

  const q = (document.getElementById('teamSearchInput')?.value || '').trim().toLowerCase();

  const fmtPlayer = (p) => {
    const inj = p.status ? ` <span style="color:#f87171; font-size:0.75rem;">[${p.status}]</span>` : '';
    const highlight = q && p.name.toLowerCase().includes(q)
      ? 'background:rgba(56,189,248,0.22); border-radius:4px; padding:0 4px;'
      : '';
    return `<div style="font-size:0.84rem; padding:2px 0; ${highlight}"><span style="color:#94a3b8; display:inline-block; width:36px;">${p.pos}</span> ${p.name.replace(/</g, '&lt;')} <span style="color:#64748b; font-size:0.76rem;">(${p.nflTeam})</span>${inj}</div>`;
  };

  const filtered = teams.filter(t => {
    if (!q) return true;
    if (t.name.toLowerCase().includes(q)) return true;
    const all = [...(t.starters || []), ...(t.bench || []), ...(t.ir || [])];
    return all.some(p => p.name.toLowerCase().includes(q));
  });

  if (!filtered.length) {
    grid.innerHTML = '<div class="muted-note">No teams or players match that search.</div>';
    return;
  }

  grid.innerHTML = filtered.map(t => `
    <div style="background:rgba(15,23,42,0.75); border:1px solid #334155; border-radius:10px; padding:12px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; border-bottom:1px solid rgba(148,163,184,0.18); padding-bottom:6px;">
        <strong style="font-size:0.98rem; color:#f8fafc;">${t.name.replace(/</g, '&lt;')}</strong>
        ${t.record ? `<span style="font-size:0.78rem; color:#38bdf8; font-weight:600;">${t.record}</span>` : ''}
      </div>
      <div style="font-size:0.74rem; text-transform:uppercase; letter-spacing:0.05em; color:#38bdf8; margin-bottom:4px;">Starters (${(t.starters || []).length})</div>
      <div style="margin-bottom:8px;">${(t.starters || []).map(fmtPlayer).join('') || '<div class="muted-note">None</div>'}</div>
      <div style="font-size:0.74rem; text-transform:uppercase; letter-spacing:0.05em; color:#f59e0b; margin-bottom:4px;">Bench (${(t.bench || []).length})</div>
      <div>${(t.bench || []).map(fmtPlayer).join('') || '<div class="muted-note">None</div>'}</div>
      ${(t.ir || []).length ? `<div style="font-size:0.74rem; text-transform:uppercase; letter-spacing:0.05em; color:#ef4444; margin:8px 0 4px;">IR (${t.ir.length})</div><div>${t.ir.map(fmtPlayer).join('')}</div>` : ''}
    </div>
  `).join('');
}

document.addEventListener('DOMContentLoaded', () => {
  initPrivateEspnInputs();

  const trendEl = document.getElementById('trendingList');
  if (trendEl) {
    trendObserver = new MutationObserver(() => {
      if (!isUpdatingChips) decorateChipsWithOwnership();
    });
    trendObserver.observe(trendEl, { childList: true });
  }

  document.getElementById('refreshBtn')?.addEventListener('click', () => {
    setTimeout(() => runEspnRelaySync(true), 300);
  });

  document.getElementById('toggleMovesBtn')?.addEventListener('click', () => {
    document.getElementById('waiverMovesList')?.classList.toggle('hidden');
  });

  setTimeout(() => runEspnRelaySync(false), 400);
});
function openEspnFaInspector(fa) {
  const card = document.getElementById('inspectorCard');
  const titleEl = document.getElementById('inspectorTitle');
  const bodyEl = document.getElementById('inspectorBody');
  if (!card || !titleEl || !bodyEl) return;

  const esc = (s) => String(s ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fmtPts = (v) => (typeof v === 'number' ? `${v} pts` : '—');
  const changeSign = fa.pctChange > 0 ? `+${fa.pctChange}%` : `${fa.pctChange}%`;
  const statusColor = fa.status && fa.status !== 'ACTIVE' ? '#f87171' : '#22c55e';
  const weekLabel = fa.week ? `Week ${fa.week}` : 'Current Week';

  titleEl.textContent = `${fa.pos} ${fa.name} (${fa.nflTeam}) · FREE AGENT`;
  bodyEl.innerHTML = `
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-bottom:10px;">
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">${esc(weekLabel)} Actual</div>
        <div style="font-size:1.15rem; font-weight:700; color:#f8fafc;">${fmtPts(fa.weekActual)}</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">${esc(weekLabel)} Proj</div>
        <div style="font-size:1.15rem; font-weight:700; color:#38bdf8;">${fmtPts(fa.weekProjected)}</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Season Total</div>
        <div style="font-size:1.15rem; font-weight:700; color:#f8fafc;">${fmtPts(fa.seasonActual)}</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Season Proj</div>
        <div style="font-size:1.15rem; font-weight:700; color:#38bdf8;">${fmtPts(fa.seasonProjected)}</div>
      </div>
    </div>
    <div style="display:flex; flex-wrap:wrap; gap:14px; font-size:0.86rem; color:#cbd5e1;">
      <span><strong>Status:</strong> <span style="color:${statusColor};">${esc(fa.status || 'ACTIVE')}</span></span>
      <span><strong>ESPN Rostered:</strong> ${esc(fa.pctOwned)}% (${esc(changeSign)} trend)</span>
      <span><strong>League Availability:</strong> <span style="color:#22c55e;">Free Agent</span></span>
    </div>
  `;

  card.classList.remove('hidden');
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}