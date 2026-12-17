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
    const seasonYr = (typeof activeSeason !== 'undefined' && activeSeason) ? activeSeason : '2026'; const url = `/api/espn?leagueId=${encodeURIComponent(lid)}&season=${encodeURIComponent(seasonYr)}${forceRefresh ? '&t=' + Date.now() : ''}`;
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

  const starterSlotRank = (p) => {
    const s = p.slotId;
    if (s === 0) return 1;
    if (s === 2) return 2;
    if (s === 4) return 3;
    if (s === 6) return 4;
    if (s === 23 || s === 3 || s === 5 || s === 7) return 5;
    if (s === 16) return 6;
    if (s === 17) return 7;
    const posOrder = { QB: 1, RB: 2, WR: 3, TE: 4, FLEX: 5, 'D/ST': 6, DEF: 6, K: 7 };
    return posOrder[p.pos] || 8;
  };

  const starterSlotLabel = (p) => {
    if (p.slotId === 23 || p.slotId === 3 || p.slotId === 5 || p.slotId === 7) return 'FLEX';
    return p.pos;
  };

  const fmtPlayer = (p, isStarter = false) => {
    const inj = p.status ? ` <span style="color:#f87171; font-size:0.75rem;">[${p.status}]</span>` : '';
    const highlight = q && p.name.toLowerCase().includes(q)
      ? 'background:rgba(56,189,248,0.22); border-radius:4px; padding:0 4px;'
      : '';
    const lbl = isStarter ? starterSlotLabel(p) : p.pos;
    const safeAttr = (v) => String(v ?? '').replace(/"/g, '&quot;');
    return `<div class="ff-team-player-row" data-name="${safeAttr(p.name)}" data-pos="${safeAttr(p.pos)}" data-team="${safeAttr(p.nflTeam)}" style="font-size:0.84rem; padding:3px 4px; border-radius:4px; cursor:pointer; ${highlight}" title="Click for weekly stats breakdown"><span style="color:#94a3b8; display:inline-block; width:40px;">${lbl}</span> <span style="text-decoration:underline; text-decoration-color:rgba(56,189,248,0.45);">${p.name.replace(/</g, '&lt;')}</span> <span style="color:#64748b; font-size:0.76rem;">(${p.nflTeam})</span>${inj}</div>`;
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
      <div style="margin-bottom:8px;">${[...(t.starters || [])].sort((a, b) => starterSlotRank(a) - starterSlotRank(b)).map(p => fmtPlayer(p, true)).join('') || '<div class="muted-note">None</div>'}</div>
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
  if (typeof inspectPlayer !== 'function') return;

  const normPos = fa.pos === 'D/ST' ? 'DEF' : fa.pos;
  const normTeam = fa.nflTeam || 'FA';

  let resolvedObj = {
    name: fa.name,
    pos: normPos,
    team: normTeam
  };

  // Match against Sleeper's cachedPlayersMap so both players and D/STs resolve to a Sleeper ID
  if (typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
    const allPlayers = Object.values(cachedPlayersMap);
    let match = null;

    if (normPos === 'DEF') {
      match = allPlayers.find(
        (p) => (p.pos === 'DEF' || p.position === 'DEF') &&
               (p.team || '').toUpperCase() === normTeam.toUpperCase()
      );
    } else {
      const targetName = (fa.name || '').trim().toLowerCase();
      match = allPlayers.find(
        (p) => (p.name || '').trim().toLowerCase() === targetName
      );
      if (!match) {
        const cleanTarget = targetName.replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
        match = allPlayers.find((p) => {
          const cleanP = (p.name || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
          return cleanP === cleanTarget;
        });
      }
    }

    if (match) {
      resolvedObj = { ...match };
    }
  }

  inspectPlayer(resolvedObj);
}



// PLATFORM_RULES_PATCH_START
window.PLATFORM_RULES = {
  ESPN: {
    key: 'ESPN',
    label: 'ESPN Rules',
    badgeColor: '#ef4444',
    defaultFormat: 'PPR',
    passing: { yd: 0.04, td: 4, int: -2, twoPt: 2 },
    rushing: { yd: 0.1, td: 6, twoPt: 2 },
    receiving: { yd: 0.1, td: 6, twoPt: 2 },
    misc: { fumLost: -2 },
    kicking: { fg0_39: 3, fg40_49: 4, fg50_59: 5, fg60p: 6, fgMiss: -1, xpm: 1, xpMiss: 0 },
    dst: {
      useApiOverlay: true,
      useYardsAllowed: true,
      useForcedFumble: false,
      sack: 1, int: 2, fumRec: 2, td: 6, safety: 2, blkKick: 2, ret2pt: 2, ff: 0, stFf: 0, stFumRec: 0,
      sourceLabel: 'ESPN Default Rules (PA + YA Stacked)',
      paSummary: '0:+5, 1-6:+4, 7-13:+3, 14-17:+1, 18-27:0, 28-34:-1, 35-45:-3, 46+:-5',
      yaSummary: '<100:+5, 100-199:+3, 200-299:+2, 300-349:0, 350-399:-1, 400-449:-3, 450-499:-5, 500-549:-6, 550+:-7',
      scorePA(pa) {
        if (pa === 0) return { label: '0 points allowed', pts: 5 };
        if (pa <= 6) return { label: '1-6 points allowed', pts: 4 };
        if (pa <= 13) return { label: '7-13 points allowed', pts: 3 };
        if (pa <= 17) return { label: '14-17 points allowed', pts: 1 };
        if (pa <= 21) return { label: '18-21 points allowed', pts: 0 };
        if (pa <= 27) return { label: '22-27 points allowed', pts: 0 };
        if (pa <= 34) return { label: '28-34 points allowed', pts: -1 };
        if (pa <= 45) return { label: '35-45 points allowed', pts: -3 };
        return { label: '46+ points allowed', pts: -5 };
      },
      scoreYA(ya) {
        if (ya < 100) return { label: 'Under 100 total yards allowed', pts: 5 };
        if (ya <= 199) return { label: '100-199 total yards allowed', pts: 3 };
        if (ya <= 299) return { label: '200-299 total yards allowed', pts: 2 };
        if (ya <= 349) return { label: '300-349 total yards allowed', pts: 0 };
        if (ya <= 399) return { label: '350-399 total yards allowed', pts: -1 };
        if (ya <= 449) return { label: '400-449 total yards allowed', pts: -3 };
        if (ya <= 499) return { label: '450-499 total yards allowed', pts: -5 };
        if (ya <= 549) return { label: '500-549 total yards allowed', pts: -6 };
        return { label: '550+ total yards allowed', pts: -7 };
      }
    }
  },
  Sleeper: {
    key: 'Sleeper',
    label: 'Sleeper Rules',
    badgeColor: '#38bdf8',
    defaultFormat: 'Half-PPR',
    passing: { yd: 0.04, td: 4, int: -1, twoPt: 2 },
    rushing: { yd: 0.1, td: 6, twoPt: 2 },
    receiving: { yd: 0.1, td: 6, twoPt: 2 },
    misc: { fumLost: -2 },
    kicking: { fg0_39: 3, fg40_49: 4, fg50_59: 5, fg60p: 5, fgMiss: -1, xpm: 1, xpMiss: -1 },
    dst: {
      useApiOverlay: false,
      useYardsAllowed: false,
      useForcedFumble: true,
      sack: 1, int: 2, fumRec: 2, td: 6, safety: 2, blkKick: 2, ret2pt: 2, ff: 1, stFf: 1, stFumRec: 1,
      sourceLabel: 'Sleeper Default Template (7-band PA, No YA, +FF)',
      paSummary: '0:+10, 1-6:+7, 7-13:+4, 14-20:+1, 21-27:0, 28-34:-1, 35+:-4 (customizable)',
      yaSummary: 'Off by default (0 pts)',
      scorePA(pa) {
        if (pa === 0) return { label: '0 points allowed', pts: 10 };
        if (pa <= 6) return { label: '1-6 points allowed', pts: 7 };
        if (pa <= 13) return { label: '7-13 points allowed', pts: 4 };
        if (pa <= 20) return { label: '14-20 points allowed', pts: 1 };
        if (pa <= 27) return { label: '21-27 points allowed', pts: 0 };
        if (pa <= 34) return { label: '28-34 points allowed', pts: -1 };
        return { label: '35+ points allowed', pts: -4 };
      },
      scoreYA() {
        return null;
      }
    }
  }
};

window.__ffSelectedWeekByPlayer = window.__ffSelectedWeekByPlayer || {};

function installWkRowStyles() {
  if (document.getElementById('ff-wk-row-styles')) return;
  const style = document.createElement('style');
  style.id = 'ff-wk-row-styles';
  style.textContent = `
    .ff-wk-row:hover, .espn-dst-wk-row:hover {
      background: rgba(148, 163, 184, 0.10);
    }
    .ff-wk-row.is-selected, .espn-dst-wk-row.is-selected {
      background: rgba(56, 189, 248, 0.16) !important;
      box-shadow: inset 3px 0 0 #38bdf8;
    }
  `;
  document.head.appendChild(style);
}

function fmtScore(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return '—';
  if (Object.is(n, -0) || Math.abs(n) < 0.0005) n = 0;
  const r1 = Math.round(n * 10) / 10;
  return Math.abs(n - r1) > 0.005 ? n.toFixed(2) : n.toFixed(1);
}

function getActivePlatformKey() {
  const activeBtn = document.querySelector('.plat-btn.active');
  const fromDom = activeBtn?.dataset?.platform;
  if (fromDom && window.PLATFORM_RULES[fromDom]) return fromDom;
  const saved = localStorage.getItem('ff_platform');
  return saved && window.PLATFORM_RULES[saved] ? saved : 'ESPN';
}

function getActiveRules() {
  return window.PLATFORM_RULES[getActivePlatformKey()] || window.PLATFORM_RULES.ESPN;
}

function getRecMultiplier(format) {
  if (format === 'PPR') return 1.0;
  if (format === 'Half-PPR') return 0.5;
  return 0.0;
}

function findEspnOwner(name, pos, teamAbbr) {
  const taken = window.espnTakenMap || {};
  const lower = (name || '').trim().toLowerCase();
  if (taken[lower]) return taken[lower];
  if (pos === 'DEF' || pos === 'D/ST') {
    const stripped = lower.replace(/\s*d\/st$/i, '').trim();
    const parts = stripped.split(/\s+/);
    const nick = parts[parts.length - 1];
    return taken[stripped] || taken[nick] || taken[`${nick} d/st`] || taken[(teamAbbr || '').toLowerCase()] || null;
  }
  const clean = lower.replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  const hit = Object.entries(taken).find(([k]) => {
    const ck = k.replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
    return ck && ck === clean;
  });
  return hit ? hit[1] : null;
}

function updateScoringGuideForPlatform() {
  const guideCard = document.getElementById('scoringGuideCard');
  if (!guideCard) return;

  const rules = getActiveRules();
  let box = document.getElementById('activePlatformRulesBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'activePlatformRulesBox';
    box.style.marginTop = '12px';
    guideCard.appendChild(box);
  }

  const espnBorder = rules.key === 'ESPN' ? '2px solid #ef4444' : '1px solid #334155';
  const sleeperBorder = rules.key === 'Sleeper' ? '2px solid #38bdf8' : '1px solid #334155';
  const activeTag = (k) => (rules.key === k ? ' <span style="font-size:0.72rem; background:#22c55e; color:#052e16; padding:1px 6px; border-radius:999px; font-weight:700; margin-left:6px;">ACTIVE</span>' : '');

  box.innerHTML = `
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap:10px; font-size:0.82rem;">
      <div style="background:rgba(15,23,42,0.75); border:${espnBorder}; border-radius:8px; padding:10px;">
        <strong style="color:#f87171;">ESPN Default Rules${activeTag('ESPN')}</strong>
        <ul style="margin:6px 0 0 16px; padding:0; color:#cbd5e1; line-height:1.45;">
          <li>Format default: <strong>Full PPR (1.0/rec)</strong></li>
          <li>Passing INT: <strong>-2</strong> | Pass TD: +4 | Fum Lost: -2</li>
          <li>Kicking: 0-39:+3, 40-49:+4, 50-59:+5, <strong>60+:+6</strong>, FG miss:-1, PAT miss:0</li>
          <li>D/ST PA (8 tiers): ${window.PLATFORM_RULES.ESPN.dst.paSummary}</li>
          <li>D/ST YA (stacked): ${window.PLATFORM_RULES.ESPN.dst.yaSummary}</li>
          <li>D/ST Events: Sack +1, INT +2, FR +2, TD +6, Safe +2, Blk +2 (no FF)</li>
        </ul>
      </div>
      <div style="background:rgba(15,23,42,0.75); border:${sleeperBorder}; border-radius:8px; padding:10px;">
        <strong style="color:#38bdf8;">Sleeper Default Template${activeTag('Sleeper')}</strong>
        <ul style="margin:6px 0 0 16px; padding:0; color:#cbd5e1; line-height:1.45;">
          <li>Format default: <strong>Half-PPR (0.5/rec)</strong></li>
          <li>Passing INT: <strong>-1</strong> | Pass TD: +4 | Fum Lost: -2</li>
          <li>Kicking: 0-39:+3, 40-49:+4, <strong>50+:+5</strong>, FG miss:-1, PAT miss:-1*</li>
          <li>D/ST PA (7 tiers): ${window.PLATFORM_RULES.Sleeper.dst.paSummary}</li>
          <li>D/ST YA: <strong>${window.PLATFORM_RULES.Sleeper.dst.yaSummary}</strong></li>
          <li>D/ST Events: Sack +1, INT +2, FR +2, TD +6, Safe +2, Blk +2, <strong>FF +1</strong>, ST FF/FR +1*</li>
        </ul>
      </div>
    </div>
    <small class="muted-note" style="display:block; margin-top:6px;">*Sleeper lets leagues customize every defensive &amp; kicking value individually; switching the top-bar ESPN / Sleeper toggle recalculates every open player and D/ST card immediately.</small>
  `;
}

function renderWeeklyBreakdownTable(weekObj) {
  const esc = (v) => String(v ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = weekObj.rows || [];
  const rowsHtml = rows.map(r => {
    const scoreVal = typeof r.score === 'number' ? r.score : 0;
    const scoreColor = scoreVal < 0 ? '#f87171' : (scoreVal > 0 ? '#4ade80' : '#94a3b8');
    return `
      <tr style="border-bottom:1px solid rgba(148,163,184,0.12);">
        <td style="padding:7px 8px; color:#e2e8f0;">${esc(r.label)}</td>
        <td style="padding:7px 8px; text-align:right; color:#94a3b8;">${esc(r.ptsPer)}</td>
        <td style="padding:7px 8px; text-align:right; color:#cbd5e1;">${esc(r.count)}</td>
        <td style="padding:7px 8px; text-align:right; font-weight:600; color:${scoreColor};">${fmtScore(scoreVal)}</td>
      </tr>`;
  }).join('');

  const metaBits = [];
  if (weekObj.pointsAllowed != null) metaBits.push(`${weekObj.pointsAllowed} PA`);
  if (weekObj.yardsAllowed != null) metaBits.push(`${weekObj.yardsAllowed} Yds Allowed`);
  const metaLine = metaBits.length ? ` · ${metaBits.join(' · ')}` : '';
  const totalVal = typeof weekObj.total === 'number' ? weekObj.total : 0;

  return `
    <div style="background:#111317; border:1px solid #334155; border-radius:10px; padding:12px; margin-top:6px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
        <strong style="color:#f8fafc;">Week ${weekObj.week} Breakdown${metaLine}</strong>
        <span style="font-size:0.74rem; color:#94a3b8;">${esc(weekObj.source)}</span>
      </div>
      <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
        <thead>
          <tr style="border-bottom:1px solid #334155; color:#94a3b8; font-size:0.74rem; letter-spacing:0.04em; text-transform:uppercase;">
            <th style="text-align:left; padding:6px 8px;">Scoring Category</th>
            <th style="text-align:right; padding:6px 8px;">Pts Per</th>
            <th style="text-align:right; padding:6px 8px;">#</th>
            <th style="text-align:right; padding:6px 8px;">Score</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="4" style="padding:8px; color:#94a3b8;">No scoring events recorded (Active).</td></tr>'}</tbody>
        <tfoot>
          <tr style="border-top:2px solid #475569; font-weight:700;">
            <td colspan="3" style="padding:8px; color:#f8fafc;">TOTAL</td>
            <td style="padding:8px; text-align:right; color:${totalVal < 0 ? '#f87171' : '#38bdf8'};">${fmtScore(totalVal)}</td>
          </tr>
        </tfoot>
      </table>
    </div>`;
}

function renderDstBreakdownTable(weekObj) {
  return renderWeeklyBreakdownTable(weekObj);
}

function computeDstForPlatform(weekNum, s, rules) {
  if (!s) return null;
  const d = rules.dst;
  const hasGame = s.pts_allow != null || s.yds_allow != null || s.sack != null || s.int != null || s.fum_rec != null || s.def_st_fum_rec != null || s.ff != null;
  if (!hasGame) return null;

  const rows = [];
  const pushRow = (label, ptsPer, count) => {
    if (!count || !ptsPer) return;
    rows.push({ label, ptsPer, count, score: Number((ptsPer * count).toFixed(2)) });
  };

  const ints = Number(s.int || 0);
  const fumRec = Number(s.fum_rec || s.def_st_fum_rec || 0);
  const sacks = Number(s.sack || 0);
  const defTd = Number(s.def_td || 0);
  const stTd = Number(s.st_td || 0);
  const combinedTd = Number(s.def_st_td || 0);
  const safeties = Number(s.safe || 0);
  const blkKicks = Number(s.blk_kick || 0);
  const ret2pt = Number(s.def_2pt || 0);

  pushRow('Each Interception', d.int, ints);
  pushRow('Each Fumble Recovered', d.fumRec, fumRec);
  pushRow('Each Sack', d.sack, sacks);

  if (d.useForcedFumble) {
    const ff = Number(s.ff || 0);
    const stFf = Number(s.st_ff || 0);
    const stFumRec = Number(s.st_fum_rec || 0);
    pushRow('Forced Fumble', d.ff, ff);
    if (stFf && !ff) pushRow('ST Forced Fumble', d.stFf, stFf);
    if (stFumRec && !fumRec) pushRow('ST Fumble Recovery', d.stFumRec, stFumRec);
  }

  if (defTd > 0 || stTd > 0) {
    pushRow('Defensive Return TD', d.td, defTd);
    pushRow('Special Teams Return TD', d.td, stTd);
  } else if (combinedTd > 0) {
    pushRow('Defensive / ST Return TD', d.td, combinedTd);
  }

  pushRow('Each Safety', d.safety, safeties);
  pushRow('Blocked Kick', d.blkKick, blkKicks);
  pushRow('2-pt Return', d.ret2pt, ret2pt);

  let pa = null;
  let ya = null;
  if (typeof s.pts_allow === 'number') {
    pa = s.pts_allow;
    const paTier = d.scorePA(pa);
    rows.push({ label: paTier.label, ptsPer: paTier.pts, count: 1, score: paTier.pts });
  }
  if (d.useYardsAllowed && typeof s.yds_allow === 'number') {
    ya = s.yds_allow;
    const yaTier = d.scoreYA(ya);
    if (yaTier) {
      rows.push({ label: yaTier.label, ptsPer: yaTier.pts, count: 1, score: yaTier.pts });
    }
  }

  const total = Number(rows.reduce((sum, r) => sum + r.score, 0).toFixed(2));
  return {
    week: weekNum,
    source: d.sourceLabel,
    total,
    pointsAllowed: pa,
    yardsAllowed: ya,
    rows
  };
}

async function inspectDstByPlatform(playerObj) {
  installWkRowStyles();
  window.__ffLastInspected = playerObj;
  const rules = getActiveRules();
  const card = document.getElementById('inspectorCard');
  const titleEl = document.getElementById('inspectorTitle');
  const bodyEl = document.getElementById('inspectorBody');
  if (!card || !titleEl || !bodyEl) return;

  const teamAbbr = (playerObj.team || playerObj.nflTeam || '').toUpperCase();
  const displayName = playerObj.name || `${teamAbbr} D/ST`;
  const season = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : '2026';

  card.classList.remove('hidden');
  titleEl.textContent = `${displayName} · D/ST (${teamAbbr}) · ${rules.label}`;
  bodyEl.innerHTML = `<span class="muted-note">Loading ${season} ${rules.label} D/ST breakdowns for ${teamAbbr}...</span>`;
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const mergedWeeks = {};
  let officialSeasonTotal = null;

  if (rules.dst.useApiOverlay) {
    const lid = (document.getElementById('leagueIdInput')?.value || localStorage.getItem('ff_espn_league_id') || '').trim();
    const swid = (document.getElementById('settingsEspnSwid')?.value || localStorage.getItem('ff_espn_swid') || '').trim();
    const s2 = (document.getElementById('settingsEspnS2')?.value || localStorage.getItem('ff_espn_s2') || '').trim();
    if (lid && swid && s2 && teamAbbr) {
      try {
        const res = await fetchWithTimeout(
          `/api/espn-dst?leagueId=${encodeURIComponent(lid)}&season=${encodeURIComponent(season)}&team=${encodeURIComponent(teamAbbr)}`,
          { cache: 'no-store', headers: { 'X-ESPN-SWID': swid, 'X-ESPN-S2': s2 } },
          12000
        );
        if (res.ok) {
          const d = await res.json();
          if (d.ok) {
            officialSeasonTotal = d.seasonTotal;
            Object.assign(mergedWeeks, d.weeks || {});
          }
        }
      } catch (_) {}
    }
  }

  if (typeof getSleeperWeekStats === 'function') {
    const tasks = [];
    for (let wk = 1; wk <= 18; wk++) {
      if (mergedWeeks[wk]) continue;
      tasks.push(
        getSleeperWeekStats(season, wk)
          .then(wkStats => {
            const parsed = computeDstForPlatform(wk, wkStats ? wkStats[teamAbbr] : null, rules);
            if (parsed) mergedWeeks[wk] = parsed;
          })
          .catch(() => {})
      );
    }
    await Promise.all(tasks);
  }

  const weekNums = Object.keys(mergedWeeks).map(Number).sort((a, b) => a - b);
  if (!weekNums.length) {
    bodyEl.innerHTML = `<span class="muted-note">No weekly D/ST game logs found for ${teamAbbr} in ${season}.</span>`;
    return;
  }

  const computedTotal = Number(weekNums.reduce((sum, w) => sum + mergedWeeks[w].total, 0).toFixed(1));
  const totalPts = officialSeasonTotal != null ? officialSeasonTotal : computedTotal;
  const ppg = Number((totalPts / weekNums.length).toFixed(1));

  const selKey = `dst_${teamAbbr}_${displayName}`.toLowerCase();
  const savedWk = window.__ffSelectedWeekByPlayer[selKey];
  const initialWeek = weekNums.includes(savedWk) ? savedWk : weekNums[weekNums.length - 1];
  const owner = findEspnOwner(displayName, 'D/ST', teamAbbr);

  const rowsHtml = weekNums.map(wk => {
    const w = mergedWeeks[wk];
    const badgeColor = w.total < 0 ? '#f87171' : (w.total >= 10 ? '#4ade80' : '#f8fafc');
    const summaryBits = w.rows
      .filter(r => r.score !== 0 || /points allowed|yards allowed/i.test(r.label))
      .map(r => `${r.label}: ${r.count} (${r.score > 0 ? '+' : ''}${fmtScore(r.score)})`)
      .join(' · ');
    const selCls = wk === initialWeek ? ' is-selected' : '';
    return `
      <tr class="espn-dst-wk-row${selCls}" data-wk="${wk}" style="cursor:pointer; border-bottom:1px solid rgba(148,163,184,0.14);">
        <td style="padding:7px 8px; font-weight:600; white-space:nowrap;">Week ${wk}</td>
        <td style="padding:7px 8px; font-weight:700; color:${badgeColor}; text-align:right; white-space:nowrap;">${fmtScore(w.total)}</td>
        <td style="padding:7px 8px; font-size:0.82rem; color:#cbd5e1;">${summaryBits.replace(/</g, '&lt;')}</td>
      </tr>`;
  }).join('');

  bodyEl.innerHTML = `
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
      <span style="display:inline-block; padding:3px 10px; border-radius:999px; font-size:0.78rem; font-weight:700; background:${rules.badgeColor}22; color:${rules.badgeColor}; border:1px solid ${rules.badgeColor};">${rules.label}</span>
      <span class="muted-note" style="font-size:0.78rem; align-self:center;">${rules.dst.useYardsAllowed ? 'Points Allowed + Yards Allowed stacked · No Forced Fumble' : '7-band Points Allowed · No Yards Allowed · +1 Forced Fumble'}</span>
    </div>
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-bottom:12px;">
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">${season} Total (${rules.key})</div>
        <div style="font-size:1.15rem; font-weight:700; color:#f8fafc;">${fmtScore(totalPts)} pts</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Points Per Game</div>
        <div style="font-size:1.15rem; font-weight:700; color:#38bdf8;">${ppg} PPG (${weekNums.length} GP)</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Synced ESPN League Status</div>
        <div style="font-size:0.95rem; font-weight:600; color:${owner ? '#f59e0b' : '#4ade80'};">${owner ? `TAKEN (${owner})` : 'FREE AGENT'}</div>
      </div>
    </div>
    <div class="muted-note" style="font-size:0.8rem; margin-bottom:6px;">Click any week row below to view its ${rules.key} scoring category breakdown (toggle ESPN / Sleeper at top to compare):</div>
    <div id="dstDetailCardHost">${renderWeeklyBreakdownTable(mergedWeeks[initialWeek])}</div>
    <table style="width:100%; border-collapse:collapse; margin-top:12px; font-size:0.88rem;">
      <thead>
        <tr style="border-bottom:1px solid #334155; color:#94a3b8; font-size:0.74rem; text-transform:uppercase;">
          <th style="text-align:left; padding:6px 8px;">Week</th>
          <th style="text-align:right; padding:6px 8px;">${rules.key} Pts</th>
          <th style="text-align:left; padding:6px 8px;">Scoring Summary</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  bodyEl.querySelectorAll('.espn-dst-wk-row').forEach(tr => {
    tr.addEventListener('click', () => {
      const wk = Number(tr.dataset.wk);
      const host = document.getElementById('dstDetailCardHost');
      if (host && mergedWeeks[wk]) {
        window.__ffSelectedWeekByPlayer[selKey] = wk;
        bodyEl.querySelectorAll('.espn-dst-wk-row').forEach(el => el.classList.remove('is-selected'));
        tr.classList.add('is-selected');
        host.innerHTML = renderWeeklyBreakdownTable(mergedWeeks[wk]);
      }
    });
  });
}

function calcSkillOrKickerBreakdown(weekNum, s, pos, format, rules) {
  if (!s) return { week: weekNum, source: `${rules.label} · ${format}`, total: 0, rows: [], summary: 'Active (0 recorded stats)' };

  const recMult = getRecMultiplier(format);
  const posRows = [];
  const negRows = [];
  const summaryParts = [];

  const pushStat = (label, ptsPer, count, summaryText, showZeroWeight = false) => {
    if (!count) return;
    if (!ptsPer && !showZeroWeight) return;
    const rawScore = Number((count * ptsPer).toFixed(2));
    const entry = { label, ptsPer, count, score: rawScore };
    if (rawScore < 0 || ptsPer < 0) negRows.push(entry);
    else posRows.push(entry);
    if (summaryText) summaryParts.push(summaryText);
  };

  if (pos === 'K') {
    const fg0_39 = Number(s.fgm_0_19 || 0) + Number(s.fgm_20_29 || 0) + Number(s.fgm_30_39 || 0);
    const fg40_49 = Number(s.fgm_40_49 || 0);
    const fg50_59 = Number(s.fgm_50_59 || 0);
    const fg60p = Number(s.fgm_60p || 0);
    const fg50pOnly = (fg50_59 || fg60p) ? 0 : Number(s.fgm_50p || 0);
    const fgTotal = Number(s.fgm || 0);
    const accounted = fg0_39 + fg40_49 + fg50_59 + fg60p + fg50pOnly;
    const unbucketed = Math.max(0, fgTotal - accounted);

    const fgShort = fg0_39 + unbucketed;
    const fg50s = fg50_59 + fg50pOnly;

    pushStat('FG Made (0-39 yds)', rules.kicking.fg0_39, fgShort, fgShort ? `${fgShort} FG 0-39` : '');
    pushStat('FG Made (40-49 yds)', rules.kicking.fg40_49, fg40_49, fg40_49 ? `${fg40_49} FG 40-49` : '');
    pushStat('FG Made (50-59 yds)', rules.kicking.fg50_59, fg50s, fg50s ? `${fg50s} FG 50-59` : '');
    pushStat('FG Made (60+ yds)', rules.kicking.fg60p, fg60p, fg60p ? `${fg60p} FG 60+` : '');
    pushStat('Extra Point Made (PAT)', rules.kicking.xpm, Number(s.xpm || 0), s.xpm ? `${s.xpm} PAT` : '');
    pushStat('FG Missed', rules.kicking.fgMiss, Number(s.fgmiss || 0), s.fgmiss ? `${s.fgmiss} FG Miss` : '');
    pushStat('Extra Point Missed', rules.kicking.xpMiss, Number(s.xpmiss || 0), s.xpmiss ? `${s.xpmiss} PAT Miss` : '', true);
  } else {
    const passYd = Number(s.pass_yd || 0);
    const passTd = Number(s.pass_td || 0);
    const passInt = Number(s.pass_int || 0);
    const pass2 = Number(s.pass_2pt || 0);

    const rushYd = Number(s.rush_yd || 0);
    const rushAtt = Number(s.rush_att || 0);
    const rushTd = Number(s.rush_td || 0);
    const rush2 = Number(s.rush_2pt || 0);

    const rec = Number(s.rec || 0);
    const recTgt = Number(s.rec_tgt || 0);
    const recYd = Number(s.rec_yd || 0);
    const recTd = Number(s.rec_td || 0);
    const rec2 = Number(s.rec_2pt || 0);

    const fumLost = Number(s.fum_lost || 0);

    const passLbl = s.pass_att ? `Passing Yards (${s.pass_cmp || 0}/${s.pass_att})` : 'Passing Yards';
    const rushLbl = rushAtt ? `Rushing Yards (${rushAtt} car)` : 'Rushing Yards';
    const recLbl = recTgt ? `Receptions (${rec}/${recTgt} tgt)` : 'Receptions';

    pushStat(passLbl, rules.passing.yd, passYd, passYd ? `${passYd} PASS YDS` : '');
    pushStat('Passing TD', rules.passing.td, passTd, passTd ? `${passTd} PASS TD` : '');
    pushStat('2-pt Passing Conversion', rules.passing.twoPt, pass2, pass2 ? `${pass2} 2PT PASS` : '');

    pushStat(rushLbl, rules.rushing.yd, rushYd, rushYd ? `${rushAtt ? rushAtt + ' CAR, ' : ''}${rushYd} RUSH YDS` : '');
    pushStat('Rushing TD', rules.rushing.td, rushTd, rushTd ? `${rushTd} RUSH TD` : '');
    pushStat('2-pt Rushing Conversion', rules.rushing.twoPt, rush2, rush2 ? `${rush2} 2PT RUSH` : '');

    pushStat(recLbl, recMult, rec, rec ? `${recTgt ? rec + '/' + recTgt : rec} REC` : '', true);
    pushStat('Receiving Yards', rules.receiving.yd, recYd, recYd ? `${recYd} REC YDS` : '');
    pushStat('Receiving TD', rules.receiving.td, recTd, recTd ? `${recTd} REC TD` : '');
    pushStat('2-pt Receiving Conversion', rules.receiving.twoPt, rec2, rec2 ? `${rec2} 2PT REC` : '');

    pushStat('Interception Thrown', rules.passing.int, passInt, passInt ? `${passInt} INT` : '');
    pushStat('Fumbles Lost', rules.misc.fumLost, fumLost, fumLost ? `${fumLost} FUM LOST` : '');
  }

  const rows = [...posRows, ...negRows];
  const total = Number(rows.reduce((sum, r) => sum + r.score, 0).toFixed(2));
  const sourceLabel = pos === 'K' ? `${rules.label} · Kicking` : `${rules.label} · ${format === 'PPR' ? 'Full PPR' : format}`;

  return {
    week: weekNum,
    source: sourceLabel,
    total,
    rows,
    summary: summaryParts.join(', ') || 'Active (0 recorded stats)'
  };
}

async function inspectOffenseOrKickerByPlatform(playerObj) {
  installWkRowStyles();
  window.__ffLastInspected = playerObj;
  const rules = getActiveRules();
  const scoringEl = document.getElementById('scoringSelect');
  const format = scoringEl?.value || rules.defaultFormat;
  const card = document.getElementById('inspectorCard');
  const titleEl = document.getElementById('inspectorTitle');
  const bodyEl = document.getElementById('inspectorBody');
  if (!card || !titleEl || !bodyEl) return;

  const season = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : '2026';

  let resolved = { ...playerObj };
  let playerId = resolved.id;
  if ((!playerId || !cachedPlayersMap[playerId]) && typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
    const allPlayers = Object.values(cachedPlayersMap);
    const targetName = (resolved.name || '').trim().toLowerCase();
    let found = allPlayers.find(p => (p.name || '').trim().toLowerCase() === targetName);
    if (!found) {
      const cleanTarget = targetName.replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
      found = allPlayers.find(p => {
        const cp = (p.name || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
        return cp && cp === cleanTarget;
      });
    }
    if (found) {
      resolved = { ...found, ...resolved, id: found.id };
      playerId = found.id;
    }
  }

  const pos = String(resolved.pos || resolved.position || '').toUpperCase();
  const team = (resolved.team || resolved.nflTeam || 'FA').toUpperCase();

  card.classList.remove('hidden');
  titleEl.textContent = `${resolved.name} · ${pos} (${team}) · ${rules.label}`;
  bodyEl.innerHTML = `<span class="muted-note">Loading ${season} weekly stats under ${rules.label} (${format})...</span>`;
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const weeksMap = {};
  if (typeof getSleeperWeekStats === 'function' && playerId) {
    const tasks = [];
    for (let wk = 1; wk <= 18; wk++) {
      tasks.push(
        getSleeperWeekStats(season, wk)
          .then(wkStats => {
            const s = wkStats ? wkStats[playerId] : null;
            if (!s) return;
            const played = s.gp === 1 || s.gms_active === 1 || s.pass_att || s.rush_att || s.rec_tgt || s.fgm || s.xpm || s.fgmiss || s.xpmiss;
            if (!played) return;
            weeksMap[wk] = calcSkillOrKickerBreakdown(wk, s, pos, format, rules);
          })
          .catch(() => {})
      );
    }
    await Promise.all(tasks);
  }

  const weekNums = Object.keys(weeksMap).map(Number).sort((a, b) => a - b);
  const totalPts = Number(weekNums.reduce((sum, w) => sum + weeksMap[w].total, 0).toFixed(2));
  const ppg = weekNums.length ? Number((totalPts / weekNums.length).toFixed(1)) : 0;

  const selKey = `${pos}_${team}_${resolved.name}`.toLowerCase();
  const savedWk = window.__ffSelectedWeekByPlayer[selKey];
  const initialWeek = weekNums.includes(savedWk) ? savedWk : (weekNums.length ? weekNums[weekNums.length - 1] : null);
  const owner = findEspnOwner(resolved.name, pos, team);

  const fmtBtn = (f, lbl) => {
    const active = format === f;
    return `<button type="button" class="ff-fmt-btn" data-fmt="${f}" style="padding:4px 10px; border-radius:6px; font-size:0.8rem; cursor:pointer; border:1px solid ${active ? '#38bdf8' : '#334155'}; background:${active ? '#0284c7' : '#0f172a'}; color:#f8fafc;">${lbl}</button>`;
  };

  const ruleTag = pos === 'QB'
    ? `Pass INT: ${rules.passing.int} · Pass TD: +${rules.passing.td} · 1 pt/25 pass yds`
    : (pos === 'K'
      ? `60+ FG: +${rules.kicking.fg60p} · PAT Miss: ${rules.kicking.xpMiss} · FG Miss: ${rules.kicking.fgMiss}`
      : `Rec: ${getRecMultiplier(format)} · Fum Lost: ${rules.misc.fumLost}`);

  const trs = weekNums.map(wk => {
    const w = weeksMap[wk];
    const scoreColor = w.total < 0 ? '#f87171' : (w.total >= 15 ? '#4ade80' : '#f8fafc');
    const selCls = wk === initialWeek ? ' is-selected' : '';
    return `
      <tr class="ff-wk-row${selCls}" data-wk="${wk}" style="cursor:pointer; border-bottom:1px solid rgba(148,163,184,0.14);">
        <td style="padding:7px 8px; font-weight:600; white-space:nowrap;">Week ${wk}</td>
        <td style="padding:7px 8px; text-align:right; font-weight:700; color:${scoreColor}; white-space:nowrap;">${fmtScore(w.total)}</td>
        <td style="padding:7px 8px; font-size:0.82rem; color:#cbd5e1;">${w.summary.replace(/</g, '&lt;')}</td>
      </tr>`;
  }).join('');

  bodyEl.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
        <span style="display:inline-block; padding:3px 10px; border-radius:999px; font-size:0.78rem; font-weight:700; background:${rules.badgeColor}22; color:${rules.badgeColor}; border:1px solid ${rules.badgeColor};">${rules.label}</span>
        ${pos === 'K' ? '' : `${fmtBtn('PPR', 'Full PPR')} ${fmtBtn('Half-PPR', 'Half-PPR')} ${fmtBtn('Standard', 'Standard')}`}
      </div>
      <span class="muted-note" style="font-size:0.78rem;">${ruleTag}</span>
    </div>
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap:10px; margin-bottom:12px;">
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">${season} Total (${pos === 'K' ? 'K' : format})</div>
        <div style="font-size:1.15rem; font-weight:700; color:#f8fafc;">${fmtScore(totalPts)} pts</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Points Per Game</div>
        <div style="font-size:1.15rem; font-weight:700; color:#38bdf8;">${ppg} PPG (${weekNums.length} GP)</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Team &amp; Health</div>
        <div style="font-size:0.95rem; font-weight:600; color:#e2e8f0;">${team} · ${resolved.status || resolved.injury || 'Healthy'}</div>
      </div>
      <div style="background:rgba(15,23,42,0.7); border:1px solid #334155; border-radius:8px; padding:10px;">
        <div style="font-size:0.74rem; color:#94a3b8; text-transform:uppercase;">Synced League Status</div>
        <div style="font-size:0.95rem; font-weight:600; color:${owner ? '#f59e0b' : '#4ade80'};">${owner ? `TAKEN (${owner})` : 'FREE AGENT'}</div>
      </div>
    </div>
    ${initialWeek != null ? `
      <div class="muted-note" style="font-size:0.8rem; margin-bottom:6px;">Click any week row below to view its exact scoring category breakdown (toggle ESPN / Sleeper at top to compare):</div>
      <div id="playerDetailCardHost">${renderWeeklyBreakdownTable(weeksMap[initialWeek])}</div>
    ` : ''}
    <table style="width:100%; border-collapse:collapse; margin-top:12px; font-size:0.88rem;">
      <thead>
        <tr style="border-bottom:1px solid #334155; color:#94a3b8; font-size:0.74rem; text-transform:uppercase;">
          <th style="text-align:left; padding:6px 8px;">Week</th>
          <th style="text-align:right; padding:6px 8px;">${pos === 'K' ? rules.key : format} Pts</th>
          <th style="text-align:left; padding:6px 8px;">Weekly Box Score Summary (${rules.key})</th>
        </tr>
      </thead>
      <tbody>${trs || '<tr><td colspan="3" style="padding:8px; color:#94a3b8;">No regular season games logged yet.</td></tr>'}</tbody>
    </table>
  `;

  bodyEl.querySelectorAll('.ff-fmt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextFmt = btn.dataset.fmt;
      if (scoringEl) {
        scoringEl.value = nextFmt;
        localStorage.setItem('ff_scoring', nextFmt);
      }
      inspectOffenseOrKickerByPlatform(resolved);
    });
  });

  bodyEl.querySelectorAll('.ff-wk-row').forEach(tr => {
    tr.addEventListener('click', () => {
      const wk = Number(tr.dataset.wk);
      const host = document.getElementById('playerDetailCardHost');
      if (host && weeksMap[wk]) {
        window.__ffSelectedWeekByPlayer[selKey] = wk;
        bodyEl.querySelectorAll('.ff-wk-row').forEach(el => el.classList.remove('is-selected'));
        tr.classList.add('is-selected');
        host.innerHTML = renderWeeklyBreakdownTable(weeksMap[wk]);
      }
    });
  });
}

(function installPlatformRulesEngine() {
  if (window.__platformEngineInstalled) return;
  window.__platformEngineInstalled = true;

  if (typeof window.inspectPlayer === 'function') {
    window.inspectPlayer = async function(playerObj) {
      const pos = String(playerObj?.pos || playerObj?.position || '').toUpperCase();
      if (pos === 'DEF' || pos === 'D/ST') {
        return inspectDstByPlatform(playerObj);
      }
      return inspectOffenseOrKickerByPlatform(playerObj);
    };
  }

  document.addEventListener('DOMContentLoaded', () => {
    installWkRowStyles();
    updateScoringGuideForPlatform();

    document.querySelectorAll('.plat-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const plat = btn.dataset.platform;
        if (!plat || !window.PLATFORM_RULES[plat]) return;
        const rules = window.PLATFORM_RULES[plat];
        localStorage.setItem('ff_platform', plat);

        const scoringEl = document.getElementById('scoringSelect');
        if (scoringEl) {
          scoringEl.value = rules.defaultFormat;
          localStorage.setItem('ff_scoring', rules.defaultFormat);
        }

        setTimeout(() => {
          updateScoringGuideForPlatform();
          const card = document.getElementById('inspectorCard');
          if (window.__ffLastInspected && card && !card.classList.contains('hidden')) {
            window.inspectPlayer(window.__ffLastInspected);
          }
        }, 0);
      });
    });
  });
})();
// PLATFORM_RULES_PATCH_END

// LEAGUE_CLICK_AND_DRAFT_START
function bindLeagueTeamPlayerClicks() {
  const grid = document.getElementById('leagueTeamsGrid');
  if (!grid || grid.dataset.clickBound === '1') return;
  grid.dataset.clickBound = '1';

  grid.addEventListener('click', (e) => {
    const row = e.target.closest('.ff-team-player-row');
    if (!row) return;
    const name = row.dataset.name;
    const pos = row.dataset.pos;
    const team = row.dataset.team;
    if (!name || typeof window.inspectPlayer !== 'function') return;

    // Open inspector directly in-place via modal overlay without switching tabs
    window.inspectPlayer({ name, pos: pos === 'D/ST' ? 'DEF' : pos, team });
  });
}

function injectEspnDraftLoaderButton() {
  const filmPanel = document.getElementById('tab-film');
  if (!filmPanel || document.getElementById('loadEspnDraftBtn')) return;
  const uploadBox = filmPanel.querySelector('.upload-box');
  if (!uploadBox) return;

  const bar = document.createElement('div');
  bar.style.cssText = 'margin:10px 0 12px 0; padding:10px 12px; border:1px solid #334155; border-radius:8px; background:rgba(15,23,42,0.75); display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;';
  bar.innerHTML = `
    <div style="font-size:0.84rem; color:#cbd5e1;">
      <strong>Skip Screenshot OCR:</strong> Load all 16 rounds directly from your synced ESPN league (matches Team Name <em>or</em> Owner Name).
    </div>
    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
      <button id="loadEspnDraftBtn" type="button" class="btn-primary" style="padding:7px 14px; font-size:0.84rem;">Load Official ESPN Draft Board</button>
      <span id="loadEspnDraftStatus" class="muted-note" style="font-size:0.8rem;"></span>
    </div>
  `;
  uploadBox.parentElement.insertBefore(bar, uploadBox);

  document.getElementById('loadEspnDraftBtn').addEventListener('click', async () => {
    const statusEl = document.getElementById('loadEspnDraftStatus');
    const lid = (document.getElementById('leagueIdInput')?.value || localStorage.getItem('ff_espn_league_id') || '').trim();
    const swid = (document.getElementById('settingsEspnSwid')?.value || localStorage.getItem('ff_espn_swid') || '').trim();
    const s2 = (document.getElementById('settingsEspnS2')?.value || localStorage.getItem('ff_espn_s2') || '').trim();
    const season = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : '2026';

    if (!lid || !swid || !s2) {
      if (statusEl) statusEl.textContent = 'Sync your ESPN league in League & Rules first.';
      return;
    }

    if (statusEl) statusEl.textContent = 'Loading full draft board from ESPN...';

    try {
      const res = await fetchWithTimeout(
        `/api/espn-draft?leagueId=${encodeURIComponent(lid)}&season=${encodeURIComponent(season)}`,
        { cache: 'no-store', headers: { 'X-ESPN-SWID': swid, 'X-ESPN-S2': s2 } },
        15000
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (statusEl) statusEl.textContent = `Error: ${data.error || 'Could not load draft'}`;
        return;
      }

      // Sync league size dropdown
      const teamCountEl = document.getElementById('teamCountSelect');
      if (teamCountEl && data.league_size) {
        teamCountEl.value = String(data.league_size);
      }

      const typedRaw = (document.getElementById('teamNameInput')?.value || '').trim().toLowerCase();
      // Split out parentheses like "The Team of Crashouts (J Hanflink)" -> ["the team of crashouts", "j hanflink"]
      const tokens = typedRaw
        .replace(/[()]/g, '|')
        .split('|')
        .map(s => s.trim())
        .filter(s => s.length >= 2);

      const matchesMyTeam = (pk) => {
        if (!tokens.length) return false;
        const tn = (pk.teamName || '').toLowerCase();
        const on = (pk.ownerName || '').toLowerCase();
        return tokens.some(tok => tn.includes(tok) || on.includes(tok) || tok.includes(tn.trim()));
      };

      const myPicks = data.picks.filter(matchesMyTeam).map(pk => ({
        pick: `${pk.round}.${String(pk.roundPick).padStart(2, '0')}`,
        name: pk.player,
        pos: pk.pos,
        team: pk.nflTeam
      }));

      const rivalPicks = data.picks
        .filter(pk => !matchesMyTeam(pk))
        .map(pk => `${pk.round}.${String(pk.roundPick).padStart(2, '0')} ${pk.player} (${pk.pos}, ${pk.nflTeam}) - ${pk.teamName}`);

      const scoring = document.getElementById('scoringSelect')?.value || 'PPR';
      const draftBox = document.getElementById('draftInput');
      if (draftBox) {
        draftBox.value = JSON.stringify({
          season: String(season),
          source: `ESPN Official Draft (${data.league_name})`,
          platform: 'ESPN',
          leagueSize: data.league_size,
          scoring,
          spatialColumnMatched: myPicks.length > 0,
          myTeam: {
            teamName: document.getElementById('teamNameInput')?.value || 'My Team',
            verifiedRosterCount: myPicks.length,
            autoExtractedRoster: myPicks,
            smudgedOrUnverifiedCells: []
          },
          otherTeamsDraftedPool: rivalPicks
        }, null, 2);
      }

      if (statusEl) {
        statusEl.textContent = myPicks.length
          ? `✅ Loaded ${myPicks.length} of your picks + ${rivalPicks.length} rival picks (${data.league_size}-Team)! Click Run AI Film Room.`
          : `Loaded ${data.picks.length} picks, but none matched "${document.getElementById('teamNameInput')?.value}". Check your team/owner name above.`;
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `Error: ${err.message}`;
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  bindLeagueTeamPlayerClicks();
  injectEspnDraftLoaderButton();
});
// LEAGUE_CLICK_AND_DRAFT_END



// STEP12_CONFIRM_AND_RECAP_START
function injectPasteRecapBox() {
  const filmPanel = document.getElementById('tab-film');
  if (!filmPanel || document.getElementById('pasteRecapContainer')) return;
  const uploadBox = filmPanel.querySelector('.upload-box');
  if (!uploadBox) return;

  const box = document.createElement('div');
  box.id = 'pasteRecapContainer';
  box.style.cssText = 'margin:10px 0 12px 0; padding:10px 12px; border:1px solid #334155; border-radius:8px; background:rgba(15,23,42,0.65);';
  box.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
      <strong style="font-size:0.86rem; color:#f8fafc;">Paste Draft Recap (Mock / Non-ESPN Drafts)</strong>
      <span class="muted-note" style="font-size:0.78rem;">Copy text from a Draft Recap page (<code>Ctrl+C</code>) and paste below to skip screenshot OCR</span>
    </div>
    <textarea id="pasteRecapInput" rows="4" placeholder="Paste Round 1 ... Round 16 draft recap text here..." style="width:100%; box-sizing:border-box; padding:8px; border-radius:6px; border:1px solid #334155; background:#0f172a; color:#f8fafc; font-size:0.82rem; font-family:inherit; resize:vertical;"></textarea>
    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:8px;">
      <button id="parseRecapBtn" type="button" class="btn-primary" style="padding:6px 14px; font-size:0.82rem;">Parse Pasted Recap</button>
      <button id="clearRecapBtn" type="button" style="padding:6px 12px; font-size:0.82rem; border-radius:6px; border:1px solid #475569; background:#1e293b; color:#cbd5e1; cursor:pointer;">Clear</button>
      <span id="parseRecapStatus" class="muted-note" style="font-size:0.8rem;"></span>
    </div>
  `;

  uploadBox.parentElement.insertBefore(box, uploadBox);

  document.getElementById('clearRecapBtn').addEventListener('click', () => {
    document.getElementById('pasteRecapInput').value = '';
    document.getElementById('parseRecapStatus').textContent = '';
  });

  document.getElementById('parseRecapBtn').addEventListener('click', () => {
    const raw = (document.getElementById('pasteRecapInput')?.value || '').trim();
    const statusEl = document.getElementById('parseRecapStatus');
    if (!raw) {
      if (statusEl) statusEl.textContent = 'Paste some draft recap text first.';
      return;
    }

    const typedRaw = (document.getElementById('teamNameInput')?.value || '').trim().toLowerCase();
    const tokens = typedRaw
      .replace(/[()]/g, '|')
      .split('|')
      .map(s => s.trim())
      .filter(s => s.length >= 2);

    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let curRound = 1;
    let pickInRound = 0;
    const myPicks = [];
    const rivalPicks = [];

    const posRegex = /\b(QB|RB|WR|TE|K|D\/ST|DEF)\b/;
    const teamRegex = /\b(ARI|ATL|BAL|BUF|CAR|CHI|CIN|CLE|DAL|DEN|DET|GB|HOU|IND|JAX|KC|LV|LAC|LAR|MIA|MIN|NE|NO|NYG|NYJ|PHI|PIT|SF|SEA|TB|TEN|WAS|FA)\b/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const rMatch = line.match(/^Round\s+(\d+)/i);
      if (rMatch) {
        curRound = Number(rMatch[1]);
        pickInRound = 0;
        continue;
      }
      if (/^(NO\.|Player|Team|Pick|Overall)$/i.test(line)) continue;

      const lower = line.toLowerCase();
      const isMyTeamLine = tokens.length > 0 && tokens.some(tok => lower.includes(tok));

      if (isMyTeamLine && i >= 1) {
        const prev = lines[i - 1];
        if (prev && !/^Round\s+\d+/i.test(prev) && !/^\d+$/.test(prev) && !/^(NO\.|Player|Team)$/i.test(prev)) {
          pickInRound += 1;
          const posM = prev.match(posRegex);
          const tmM = prev.match(teamRegex);
          const cleanName = prev
            .replace(/\b(QB|RB|WR|TE|K|D\/ST|DEF)\b/g, '')
            .replace(/[,·|-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          myPicks.push({
            pick: `${curRound}.${String(pickInRound).padStart(2, '0')}`,
            name: cleanName || prev,
            pos: posM ? (posM[1] === 'DEF' ? 'D/ST' : posM[1]) : 'FLEX',
            team: tmM ? tmM[1] : 'FA'
          });
          continue;
        }
      }

      if (posRegex.test(line) && !isMyTeamLine && line.length > 4 && line.length < 80) {
        const nextLine = lines[i + 1] || '';
        const ownerTag = nextLine && !posRegex.test(nextLine) && !/^Round\s+\d+/i.test(nextLine) && !/^\d+$/.test(nextLine) ? ` - ${nextLine}` : '';
        rivalPicks.push(`R${curRound} ${line}${ownerTag}`);
      }
    }

    const leagueSize = Number(document.getElementById('teamCountSelect')?.value || 12);
    const scoring = document.getElementById('scoringSelect')?.value || 'PPR';
    const season = typeof activeSeason !== 'undefined' && activeSeason ? activeSeason : '2026';
    const draftBox = document.getElementById('draftInput');

    if (draftBox) {
      draftBox.value = JSON.stringify({
        season: String(season),
        source: 'Pasted Draft Recap Text',
        platform: localStorage.getItem('ff_platform') || 'ESPN',
        leagueSize,
        scoring,
        spatialColumnMatched: myPicks.length > 0,
        myTeam: {
          teamName: document.getElementById('teamNameInput')?.value || 'My Team',
          verifiedRosterCount: myPicks.length,
          autoExtractedRoster: myPicks,
          smudgedOrUnverifiedCells: []
        },
        otherTeamsDraftedPool: rivalPicks.slice(0, 260)
      }, null, 2);
    }

    if (statusEl) {
      statusEl.textContent = myPicks.length
        ? `✅ Parsed ${myPicks.length} of your picks + ${Math.min(rivalPicks.length, 260)} rival lines! Click Run AI Film Room.`
        : `Parsed 0 picks matching "${document.getElementById('teamNameInput')?.value}". Double-check your Team/Owner name above.`;
    }
  });
}

function injectClarifyActionBar() {
  const thread = document.getElementById('filmChatThread');
  if (!thread || document.getElementById('ffClarifyBar')) return;

  const bar = document.createElement('div');
  bar.id = 'ffClarifyBar';
  bar.style.cssText = 'display:none; margin-top:10px; padding:10px 12px; border:1px solid #334155; border-radius:8px; background:rgba(15,23,42,0.85);';
  bar.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
      <span style="font-size:0.84rem; color:#e2e8f0;"><strong>Is the extracted roster &amp; draft info above correct?</strong></span>
      <div style="display:flex; gap:8px;">
        <button id="ffConfirmCheckBtn" type="button" style="padding:6px 12px; border-radius:6px; border:1px solid #16a34a; background:#15803d; color:#f0fdf4; font-weight:700; cursor:pointer; font-size:0.84rem;">✓ Yes, Confirm</button>
        <button id="ffRejectXBtn" type="button" style="padding:6px 12px; border-radius:6px; border:1px solid #dc2626; background:#991b1b; color:#fef2f2; font-weight:700; cursor:pointer; font-size:0.84rem;">✕ No, Needs Fix</button>
      </div>
    </div>
    <div id="ffFixBox" style="display:none; margin-top:10px;">
      <label for="ffFixInput" style="display:block; font-size:0.8rem; color:#cbd5e1; margin-bottom:4px;">What's wrong or what corrections need to be made?</label>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <input id="ffFixInput" type="text" placeholder="e.g., I drafted X instead of Y, or Round 4 pick was..." style="flex:1; min-width:220px; padding:7px 10px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-size:0.84rem;" />
        <button id="ffSendFixBtn" type="button" class="btn-primary" style="padding:7px 14px; font-size:0.84rem;">Send Correction</button>
      </div>
    </div>
  `;

  thread.parentElement.insertBefore(bar, thread.nextSibling);

  const confirmedTag = document.createElement('div');
  confirmedTag.id = 'ffConfirmedTag';
  confirmedTag.style.cssText = 'display:none; margin-top:8px; font-size:0.8rem; color:#4ade80;';
  confirmedTag.innerHTML = '✓ Roster confirmed · <a href="#" id="ffReopenIssueLink" style="color:#94a3b8; text-decoration:underline;">Report an issue</a>';
  bar.parentElement.insertBefore(confirmedTag, bar.nextSibling);

  let ffRosterConfirmed = false;

  document.getElementById('ffReopenIssueLink').addEventListener('click', (e) => {
    e.preventDefault();
    ffRosterConfirmed = false;
    confirmedTag.style.display = 'none';
    bar.style.display = 'block';
    document.getElementById('ffFixBox').style.display = 'block';
    document.getElementById('ffFixInput')?.focus();
  });

  const sendViaFollowup = (msg) => {
    const input = document.getElementById('followupInput');
    const sendBtn = document.getElementById('sendFollowupBtn');
    if (input && sendBtn) {
      input.value = msg;
      sendBtn.click();
    }
  };

  document.getElementById('ffConfirmCheckBtn').addEventListener('click', () => {
    ffRosterConfirmed = true;
    bar.style.display = 'none';
    document.getElementById('ffFixBox').style.display = 'none';
    confirmedTag.style.display = 'block';
    sendViaFollowup('Confirmed: the roster and league details are complete and accurate. Keep the exact same objective grading criteria (do not inflate or deflate the grade just for confirming) and present the final clean breakdown without asking more clarifying questions.');
  });

  document.getElementById('ffRejectXBtn').addEventListener('click', () => {
    document.getElementById('ffFixBox').style.display = 'block';
    document.getElementById('ffFixInput')?.focus();
  });

  const submitFix = () => {
    const fixInput = document.getElementById('ffFixInput');
    const val = (fixInput?.value || '').trim();
    if (!val) return;
    fixInput.value = '';
    document.getElementById('ffFixBox').style.display = 'none';
    bar.style.display = 'none';
    sendViaFollowup(`Corrections needed to my draft data: ${val}. Please update your analysis based on these corrections.`);
  };

  document.getElementById('ffSendFixBtn').addEventListener('click', submitFix);
  document.getElementById('ffFixInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitFix();
    }
  });

  const resetConfirmState = () => {
    ffRosterConfirmed = false;
    bar.style.display = 'none';
    document.getElementById('ffFixBox').style.display = 'none';
    confirmedTag.style.display = 'none';
  };
  document.getElementById('resetChatBtn')?.addEventListener('click', resetConfirmState);
  document.getElementById('analyzeDraftBtn')?.addEventListener('click', resetConfirmState);

  const obs = new MutationObserver(() => {
    const msgs = thread.querySelectorAll('.chat-msg');
    if (msgs.length > 0 && !ffRosterConfirmed) {
      bar.style.display = 'block';
    } else if (msgs.length === 0) {
      bar.style.display = 'none';
    }
  });
  obs.observe(thread, { childList: true });
}
// STEP12_CONFIRM_AND_RECAP_END

// INSPECTOR_STAY_IN_TAB_START
function initInPlaceInspectorModal() {
  const card = document.getElementById('inspectorCard');
  if (!card || document.getElementById('ffInspectorBackdrop')) return;

  // Save inline home slot inside #tab-wire so Wire tab stays identical
  const homeAnchor = document.createComment('ff-inspector-home');
  card.parentNode.insertBefore(homeAnchor, card);

  const backdrop = document.createElement('div');
  backdrop.id = 'ffInspectorBackdrop';
  backdrop.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(2,6,23,0.72); backdrop-filter:blur(2px); z-index:9998;';
  document.body.appendChild(backdrop);

  const style = document.createElement('style');
  style.textContent = `
    #inspectorCard.ff-inspector-modal {
      position: fixed !important;
      top: 50% !important;
      left: 50% !important;
      transform: translate(-50%, -50%) !important;
      width: min(94vw, 780px) !important;
      max-height: 86vh !important;
      overflow-y: auto !important;
      z-index: 9999 !important;
      margin: 0 !important;
      border: 1px solid #475569 !important;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.72) !important;
    }
  `;
  document.head.appendChild(style);

  const origScrollIntoView = card.scrollIntoView ? card.scrollIntoView.bind(card) : null;
  let isModalOpen = false;
  let savedScrollY = 0;

  const activeTabName = () => document.querySelector('.tab.active')?.dataset?.tab || 'wire';

  const openAsModal = () => {
    if (isModalOpen) return;
    isModalOpen = true;
    savedScrollY = window.scrollY;
    card.scrollIntoView = () => {};
    card.classList.add('ff-inspector-modal');
    document.body.appendChild(card);
    backdrop.style.display = 'block';
  };

  const dockBackInline = () => {
    if (!isModalOpen) return;
    isModalOpen = false;
    backdrop.style.display = 'none';
    card.classList.remove('ff-inspector-modal');
    if (homeAnchor.parentNode) {
      homeAnchor.parentNode.insertBefore(card, homeAnchor.nextSibling);
    }
    if (origScrollIntoView) card.scrollIntoView = origScrollIntoView;
  };

  const closeModal = () => {
    card.classList.add('hidden');
    dockBackInline();
  };

  backdrop.addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isModalOpen) closeModal();
  });

  // Guard clicks originating inside #leagueTeamsGrid so nothing drags you back to 32-Team Wire
  window.__ffBlockWireJumpUntil = 0;
  let returnTab = null;

  document.addEventListener('click', (e) => {
    // Allow manual clicks on any tab button and dock inspector back cleanly
    const tabBtn = e.target.closest?.('.tab');
    if (tabBtn) {
      if (!e.isTrusted && tabBtn.dataset.tab === 'wire' && Date.now() < window.__ffBlockWireJumpUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.isTrusted && isModalOpen) {
        closeModal();
      }
      return;
    }

    // Click inside League Teams player grid
    if (e.target.closest?.('#leagueTeamsGrid')) {
      const cur = activeTabName();
      if (cur !== 'wire') {
        returnTab = cur;
        window.__ffBlockWireJumpUntil = Date.now() + 1500;
        savedScrollY = window.scrollY;
        card.scrollIntoView = () => {};

        // If any handler toggled .active directly to #tab-wire instead of calling .click(), snap back instantly
        setTimeout(() => {
          if (returnTab && activeTabName() === 'wire' && Date.now() < window.__ffBlockWireJumpUntil) {
            document.querySelectorAll('.tab, .panel').forEach(el => el.classList.remove('active'));
            document.querySelector(`.tab[data-tab="${returnTab}"]`)?.classList.add('active');
            document.getElementById(`tab-${returnTab}`)?.classList.add('active');
            window.scrollTo({ top: savedScrollY, behavior: 'instant' });
          }
          if (!isModalOpen && origScrollIntoView && card.classList.contains('hidden')) {
            card.scrollIntoView = origScrollIntoView;
          }
        }, 0);
      }
    }
  }, true);

  // Watch #inspectorCard hidden class: modal on non-Wire tabs, inline on 32-Team Wire
  const classObs = new MutationObserver(() => {
    const isHidden = card.classList.contains('hidden');
    if (!isHidden) {
      if (activeTabName() !== 'wire' || (returnTab && Date.now() < window.__ffBlockWireJumpUntil)) {
        openAsModal();
      }
    } else if (isModalOpen) {
      dockBackInline();
    }
  });
  classObs.observe(card, { attributes: true, attributeFilter: ['class'] });
}

document.addEventListener('DOMContentLoaded', () => {
  injectPasteRecapBox();
  injectClarifyActionBar();
  initInPlaceInspectorModal();
});
// INSPECTOR_STAY_IN_TAB_END



// MISSING_WEEKS_ROWS_START
function injectMissingInspectorWeeks() {
  const body = document.getElementById('inspectorBody');
  const title = document.getElementById('inspectorTitle');
  if (!body || !title) return;

  let isInjecting = false;
  const fillRows = () => {
    if (isInjecting) return;

    // Skip D/ST cards (handled separately by /api/espn-dst)
    const titleText = title.textContent || '';
    if (/\b(D\/ST|DEF)\b/i.test(titleText)) return;

    // Find ONLY the actual Week-by-Week gamelog table (never the Scoring Category breakdown box)
    const allTables = Array.from(body.querySelectorAll('table'));
    const table = allTables.find(t => {
      const headText = (t.querySelector('thead')?.textContent || '').trim();
      if (/scoring\s*category|pts\s*per/i.test(headText)) return false;
      const firstTh = (t.querySelector('thead th')?.textContent || '').trim();
      if (/^(wk|week)$/i.test(firstTh)) return true;
      const firstTd = (t.querySelector('tbody tr td')?.textContent || '').trim();
      return /^(?:wk|week|w)\s*\d{1,2}\b/i.test(firstTd);
    });

    const tbody = table?.querySelector('tbody');
    if (!table || !tbody) return;
    if (tbody.dataset.ffWeeksFilled === '1') return;

    // Parse "Name · POS (TEAM)" from inspectorTitle
    const tm = titleText.match(/\(([A-Z]{2,3})\)/);
    const nflTeam = tm ? tm[1] : '';
    const rawName = titleText.split('·')[0].replace(/^(QB|RB|WR|TE|K)\s+/i, '').trim();
    const norm = (s) => String(s || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();

    let pMeta = null;
    if (typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
      const target = norm(rawName);
      pMeta = Object.values(cachedPlayersMap).find(p => norm(p?.name) === target) || null;
    }

    const teamCode = (nflTeam || pMeta?.team || '').toUpperCase();
    const seasonYr = (typeof activeSeason !== 'undefined' && activeSeason) ? activeSeason : '2026';
    const cache = (typeof weeklyStatsCache === 'object' && weeklyStatsCache) ? weeklyStatsCache : {};

    // Clear any previously injected placeholder rows before recalculating
    tbody.querySelectorAll('.ff-missing-week-row').forEach(el => el.remove());

    const existingRows = Array.from(tbody.querySelectorAll('tr'));
    const presentWeeks = new Set();
    const colCount = table.querySelectorAll('thead th').length || existingRows[0]?.children?.length || 4;

    const parseWeekNum = (txt) => {
      const m = String(txt || '').trim().match(/^(?:week|wk|w)?\s*(\d{1,2})\b/i);
      return m ? Number(m[1]) : null;
    };

    existingRows.forEach(tr => {
      const wNum = parseWeekNum(tr.children[0]?.textContent);
      if (wNum && wNum >= 1 && wNum <= 18) presentWeeks.add(wNum);
    });

    // Find latest cached week with real NFL games
    let maxWk = 0;
    for (let wk = 1; wk <= 18; wk++) {
      const wkData = cache[`${seasonYr}_${wk}`];
      if (wkData && Object.keys(wkData).length > 50) maxWk = wk;
    }
    if (maxWk === 0 && presentWeeks.size > 0) {
      maxWk = Math.max(...presentWeeks);
    }
    if (maxWk === 0) return;

    const teamPlayedWeek = (wk) => {
      if (!teamCode || teamCode === 'FA') return false;
      const wkData = cache[`${seasonYr}_${wk}`];
      if (!wkData) return true;
      if (wkData[teamCode]) return true;
      if (typeof cachedPlayersMap === 'object' && cachedPlayersMap) {
        for (const [pid, meta] of Object.entries(cachedPlayersMap)) {
          if (String(meta?.team || '').toUpperCase() === teamCode && wkData[pid]) {
            const st = wkData[pid];
            if (st.pass_att || st.rush_att || st.rec_tgt || st.gp === 1) return true;
          }
        }
        return false;
      }
      return true;
    };

    const rowsToAdd = [];
    for (let wk = 1; wk <= maxWk; wk++) {
      if (presentWeeks.has(wk)) continue;

      const wkData = cache[`${seasonYr}_${wk}`] || {};
      const st = pMeta?.id ? wkData[pMeta.id] : null;
      const played = st && (st.gp === 1 || st.gms_active === 1);
      const isTeamBye = teamCode && teamCode !== 'FA' && !teamPlayedWeek(wk);

      let reason = 'DNP / Inactive (no stats)';
      let badgeColor = '#94a3b8';

      if (isTeamBye) {
        reason = `BYE (${teamCode})`;
        badgeColor = '#38bdf8';
      } else if (!teamCode || teamCode === 'FA') {
        reason = 'DNP · Free Agent / No team';
        badgeColor = '#f59e0b';
      } else if (played) {
        reason = 'Active · No recorded stats';
        badgeColor = '#cbd5e1';
      } else if (wk === maxWk && (pMeta?.injury_status || (pMeta?.injury && pMeta.injury !== 'Healthy'))) {
        const liveInj = pMeta?.injury_status || pMeta?.injury;
        reason = `DNP · ${String(liveInj).toUpperCase()}`;
        badgeColor = '#f87171';
      }

      const tr = document.createElement('tr');
      tr.className = 'ff-missing-week-row';
      tr.style.opacity = '0.72';
      tr.style.borderBottom = '1px solid rgba(148,163,184,0.14)';
      tr.innerHTML =
        `<td style="padding:7px 8px; white-space:nowrap;">Week ${wk}</td>` +
        `<td style="padding:7px 8px; text-align:right; color:#64748b;">—</td>` +
        `<td class="ff-missing-reason" colspan="${Math.max(1, colCount - 2)}" style="padding:7px 8px; color:${badgeColor}; font-style:italic; font-size:0.82rem;">${reason}</td>`;
      rowsToAdd.push({ wk, tr });
    }

    isInjecting = true;
    try {
      if (rowsToAdd.length > 0) {
        const combined = [];
        existingRows.forEach(tr => {
          const wNum = parseWeekNum(tr.children[0]?.textContent);
          combined.push({ wk: wNum ?? 99, tr });
        });
        rowsToAdd.forEach(item => combined.push(item));
        combined.sort((a, b) => a.wk - b.wk);
        combined.forEach(item => tbody.appendChild(item.tr));
      }
      tbody.dataset.ffWeeksFilled = '1';
    } finally {
      isInjecting = false;
    }
  };

  const obs = new MutationObserver(() => fillRows());
  obs.observe(body, { childList: true, subtree: true });
}

document.addEventListener('DOMContentLoaded', () => {
  injectMissingInspectorWeeks();
});
// MISSING_WEEKS_ROWS_END