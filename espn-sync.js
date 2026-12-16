window.espnTakenMap = window.espnTakenMap || {};
window.espnRecentMoves = window.espnRecentMoves || [];

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function injectLeagueSettingsCard() {
  if (document.getElementById('espnPrivateSettingsCard')) return;
  const rulesSection = document.getElementById('league') || document.getElementById('rules') || document.querySelectorAll('section.tab-panel, .tab-content')[2];
  if (!rulesSection) return;

  const savedLid = localStorage.getItem('ff_espn_league_id') || '2103759408';
  const savedSwid = localStorage.getItem('ff_espn_swid') || '';
  const savedS2 = localStorage.getItem('ff_espn_s2') || '';

  const card = document.createElement('div');
  card.id = 'espnPrivateSettingsCard';
  card.className = 'card';
  card.style.marginBottom = '16px';
  card.innerHTML = `
    <h2 style="margin-bottom:8px;">Private ESPN League Connection</h2>
    <p class="muted-note" style="margin-bottom:12px;">Enter your ESPN League ID, SWID, and <code>espn_s2</code> cookie below. Stored locally in your browser—never uploaded to GitHub.</p>
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:10px; align-items:end;">
      <div>
        <label style="display:block; font-size:0.78rem; color:#94a3b8; margin-bottom:4px;">1. ESPN League ID</label>
        <input id="settingsLeagueId" type="text" placeholder="e.g. 2103759408" value="${savedLid}" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#f8fafc;" />
      </div>
      <div>
        <label style="display:block; font-size:0.78rem; color:#94a3b8; margin-bottom:4px;">2. SWID Cookie</label>
        <input id="settingsEspnSwid" type="text" placeholder="{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}" value="${savedSwid}" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#f8fafc;" />
      </div>
      <div>
        <label style="display:block; font-size:0.78rem; color:#94a3b8; margin-bottom:4px;">3. ESPN S2 (espn_s2)</label>
        <input id="settingsEspnS2" type="password" placeholder="Paste espn_s2 cookie..." value="${savedS2}" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#f8fafc;" />
      </div>
    </div>
    <div style="margin-top:10px; display:flex; align-items:center; gap:12px;">
      <button id="settingsSaveEspnBtn" class="btn-secondary" style="padding:8px 16px;">Save &amp; Sync</button>
      <div id="settingsEspnStatus" class="muted-note">Ready to sync...</div>
    </div>
  `;
  rulesSection.prepend(card);

  document.getElementById('settingsSaveEspnBtn')?.addEventListener('click', async () => {
    const lid = document.getElementById('settingsLeagueId')?.value?.trim() || '2103759408';
    const swid = document.getElementById('settingsEspnSwid')?.value?.trim() || '';
    const s2 = document.getElementById('settingsEspnS2')?.value?.trim() || '';
    const statusEl = document.getElementById('settingsEspnStatus');

    localStorage.setItem('ff_espn_league_id', lid);
    if (swid) localStorage.setItem('ff_espn_swid', swid);
    if (s2) localStorage.setItem('ff_espn_s2', s2);

    if (statusEl) statusEl.textContent = 'Syncing with ESPN...';
    await runEspnRelaySync(true);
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

  const lid = (document.getElementById('settingsLeagueId')?.value || localStorage.getItem('ff_espn_league_id') || '2103759408').trim();
  const swid = (document.getElementById('settingsEspnSwid')?.value || localStorage.getItem('ff_espn_swid') || '').trim();
  const s2 = (document.getElementById('settingsEspnS2')?.value || localStorage.getItem('ff_espn_s2') || '').trim();

  if (!swid || !s2) {
    if (statusEl) statusEl.textContent = 'Paste your SWID and espn_s2 above and click Save & Sync.';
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
    localStorage.setItem('ff_espn_taken', JSON.stringify(window.espnTakenMap));
    localStorage.setItem('ff_espn_moves', JSON.stringify(window.espnRecentMoves));

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const summary = `${data.league_name || 'ESPN League'} synced (${timeStr}) · ${Object.keys(window.espnTakenMap).length} rostered`;

    const dbStatus = document.getElementById('dbStatus');
    if (dbStatus) dbStatus.textContent = summary;
    if (statusEl) statusEl.textContent = `✅ Connected: ${summary}`;

    if (activityCard && movesList) {
      activityCard.classList.remove('hidden');
      if (activityTitle) {
        activityTitle.textContent = `${data.league_name || 'League'} · Recent Waiver & Trade Report (${window.espnRecentMoves.length})`;
      }
      movesList.innerHTML = window.espnRecentMoves.length
        ? window.espnRecentMoves.map((m) => `<div style="padding:4px 0; border-bottom:1px solid rgba(148,163,184,0.12);">• ${m.replace(/</g, '&lt;')}</div>`).join('')
        : 'No recent waiver transactions posted yet.';
    }

    document.querySelectorAll('#trendingList .chip').forEach(c => delete c.dataset.espnTagged);
    decorateChipsWithOwnership();
    return true;
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = `⚠️ Connection error: ${err.message}`;
    }
    const saved = localStorage.getItem('ff_espn_taken');
    if (saved) {
      window.espnTakenMap = JSON.parse(saved);
      decorateChipsWithOwnership();
    }
    return false;
  }
}

function decorateChipsWithOwnership() {
  const taken = window.espnTakenMap || {};
  if (Object.keys(taken).length === 0) return;

  document.querySelectorAll('#trendingList .chip').forEach((chip) => {
    if (chip.dataset.espnTagged === '1') return;
    const raw = chip.textContent || '';
    const match = raw.match(/^[A-Z]+\s+(.+?)\s+\([A-Z]{2,3}\)/);
    if (!match) return;
    const playerName = match[1].trim().toLowerCase();
    const owner = taken[playerName];
    chip.dataset.espnTagged = '1';
    if (owner) {
      chip.appendChild(document.createTextNode(` · TAKEN (${owner})`));
      chip.style.opacity = '0.58';
    } else {
      chip.appendChild(document.createTextNode(' · FREE AGENT'));
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  injectLeagueSettingsCard();

  const trendEl = document.getElementById('trendingList');
  if (trendEl) {
    const obs = new MutationObserver(() => decorateChipsWithOwnership());
    obs.observe(trendEl, { childList: true });
  }

  document.getElementById('refreshBtn')?.addEventListener('click', () => {
    setTimeout(() => runEspnRelaySync(true), 300);
  });

  document.getElementById('toggleMovesBtn')?.addEventListener('click', () => {
    document.getElementById('waiverMovesList')?.classList.toggle('hidden');
  });

  setTimeout(() => runEspnRelaySync(false), 400);
});