window.espnTakenMap = window.espnTakenMap || {};
window.espnRecentMoves = window.espnRecentMoves || [];

function getRelayBase() {
  const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  return isLocal ? '' : 'http://127.0.0.1:11435';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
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

  const card = document.createElement('div');
  card.id = 'espnPrivateSettingsCard';
  card.className = 'card';
  card.style.marginBottom = '16px';
  card.innerHTML = `
    <h2 style="margin-bottom:8px;">Private ESPN League Connection</h2>
    <p class="muted-note" style="margin-bottom:12px;">Enter your ESPN League ID and <code>espn_s2</code> cookie here. Saved locally on your PC—never uploaded to GitHub.</p>
    <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
      <input id="settingsLeagueId" type="text" placeholder="ESPN League ID (e.g. 2103759408)" value="2103759408" style="flex:1 1 180px; padding:8px 10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#f8fafc;" />
      <input id="settingsEspnS2" type="password" placeholder="Paste espn_s2 cookie to update..." style="flex:2 1 280px; padding:8px 10px; border-radius:8px; border:1px solid #334155; background:#0f172a; color:#f8fafc;" />
      <button id="settingsSaveEspnBtn" class="btn-secondary" style="padding:8px 14px;">Save &amp; Sync</button>
    </div>
    <div id="settingsEspnStatus" class="muted-note" style="margin-top:8px;">Checking connection...</div>
  `;
  rulesSection.prepend(card);

  document.getElementById('settingsSaveEspnBtn')?.addEventListener('click', async () => {
    const lid = document.getElementById('settingsLeagueId')?.value?.trim();
    const s2 = document.getElementById('settingsEspnS2')?.value?.trim();
    const statusEl = document.getElementById('settingsEspnStatus');
    if (statusEl) statusEl.textContent = 'Saving and syncing...';
    try {
      const payload = {};
      if (lid) payload.league_id = lid;
      if (s2) payload.espn_s2 = s2;
      await fetchWithTimeout(`${getRelayBase()}/espn-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, 6000);
      if (s2) document.getElementById('settingsEspnS2').value = '';
      await runEspnRelaySync(true);
    } catch (e) {
      if (statusEl) statusEl.textContent = `Could not save: ${e.message}. Make sure you are on http://127.0.0.1:11435.`;
    }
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

  try {
    const fetchOpts = { cache: 'no-store' };
    if (location.protocol === 'https:') {
      fetchOpts.targetAddressSpace = 'loopback';
    }
    const url = `${getRelayBase()}/espn-state${forceRefresh ? '?force=1' : ''}`;
    const res = await fetchWithTimeout(url, fetchOpts, 12000);
    const data = await res.json();

    if (!res.ok || !data.ok) {
      if (statusEl) {
        statusEl.textContent = data.error_code === 'COOKIE_EXPIRED'
          ? '⚠️ ESPN cookie expired. Paste a fresh espn_s2 above and click Save & Sync.'
          : `⚠️ Relay error: ${data.error || 'Unknown error'}`;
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
        ? window.espnRecentMoves.map((m) => `<div style="padding:3px 0; border-bottom:1px solid rgba(148,163,184,0.12);">• ${m.replace(/</g, '&lt;')}</div>`).join('')
        : 'No recent waiver transactions posted yet.';
    }

    decorateChipsWithOwnership();
    return true;
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = `Offline on this URL (${err.message}). Open <a href="http://127.0.0.1:11435" style="color:#38bdf8; text-decoration:underline;">http://127.0.0.1:11435</a> for live private ESPN sync.`;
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