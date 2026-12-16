window.espnTakenMap = window.espnTakenMap || {};
window.espnRecentMoves = window.espnRecentMoves || [];

function getRelayEndpoint(forceRefresh = false) {
  const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  const base = isLocal ? '/espn-state' : 'http://127.0.0.1:11435/espn-state';
  return forceRefresh ? `${base}?force=1` : base;
}

async function runEspnRelaySync(forceRefresh = false) {
  const banner = document.getElementById('cookieAlertBanner');
  const bannerText = document.getElementById('cookieAlertText');
  const recheckBtn = document.getElementById('recheckCookieBtn');
  const activityCard = document.getElementById('waiverActivityCard');
  const activityTitle = document.getElementById('waiverActivityTitle');
  const movesList = document.getElementById('waiverMovesList');

  if (recheckBtn) {
    recheckBtn.disabled = true;
    recheckBtn.textContent = 'Checking...';
  }

  try {
    const fetchOpts = { cache: 'no-store' };
    if (location.protocol === 'https:') {
      fetchOpts.targetAddressSpace = 'loopback';
    }
    const res = await fetch(getRelayEndpoint(forceRefresh), fetchOpts);
    const data = await res.json();

    if (!res.ok || !data.ok) {
      if (banner && bannerText) {
        banner.classList.remove('hidden');
        banner.style.display = 'flex';
        bannerText.innerHTML = data.error_code === 'COOKIE_EXPIRED'
          ? `⚠️ ESPN rejected your session cookie (${data.error || '401/403'}). Refresh <code>espn_s2</code> in <code>espn_relay.py</code> and click Re-Check.`
          : `⚠️ ESPN Relay error (${new Date().toLocaleTimeString()}): <code>${data.error || 'Unknown error'}</code>`;
      }
      return false;
    }

    if (banner) {
      banner.classList.add('hidden');
      banner.style.display = 'none';
    }

    window.espnTakenMap = data.taken_players || {};
    window.espnRecentMoves = data.recent_moves || [];
    localStorage.setItem('ff_espn_taken', JSON.stringify(window.espnTakenMap));
    localStorage.setItem('ff_espn_moves', JSON.stringify(window.espnRecentMoves));

    const dbStatus = document.getElementById('dbStatus');
    if (dbStatus) {
      dbStatus.textContent = `${data.league_name || 'ESPN League'} synced (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}) · ${Object.keys(window.espnTakenMap).length} rostered`;
    }

    if (activityCard && movesList) {
      activityCard.classList.remove('hidden');
      if (activityTitle) {
        activityTitle.textContent = `${data.league_name || 'League'} · Recent Waiver & Trade Report (${window.espnRecentMoves.length})`;
      }
      movesList.innerHTML = window.espnRecentMoves.length
        ? window.espnRecentMoves.map((m) => `<div>• ${m.replace(/</g, '&lt;')}</div>`).join('')
        : 'No recent waiver transactions posted yet.';
    }

    decorateChipsWithOwnership();
    return true;
  } catch (err) {
    console.warn('[Fantasy Fan ESPN Relay]', err);
    if (banner && bannerText) {
      banner.classList.remove('hidden');
      banner.style.display = 'flex';
      bannerText.innerHTML = `⚠️ Browser blocked loopback relay at ${new Date().toLocaleTimeString()} (<code>${err.message}</code>). Open <a href="http://127.0.0.1:11435" style="color:#fff; text-decoration:underline;">http://127.0.0.1:11435</a> directly for instant zero-block ESPN sync.`;
    }
    const saved = localStorage.getItem('ff_espn_taken');
    if (saved) {
      window.espnTakenMap = JSON.parse(saved);
      decorateChipsWithOwnership();
    }
    return false;
  } finally {
    if (recheckBtn) {
      recheckBtn.disabled = false;
      recheckBtn.textContent = 'Re-Check Relay';
    }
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
  const trendEl = document.getElementById('trendingList');
  if (trendEl) {
    const obs = new MutationObserver(() => decorateChipsWithOwnership());
    obs.observe(trendEl, { childList: true });
  }

  document.getElementById('refreshBtn')?.addEventListener('click', () => {
    setTimeout(() => runEspnRelaySync(true), 300);
  });

  document.getElementById('recheckCookieBtn')?.addEventListener('click', () => {
    runEspnRelaySync(true);
  });

  document.getElementById('toggleMovesBtn')?.addEventListener('click', () => {
    document.getElementById('waiverMovesList')?.classList.toggle('hidden');
  });

  setTimeout(() => runEspnRelaySync(false), 600);
});