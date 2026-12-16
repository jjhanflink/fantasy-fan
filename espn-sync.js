window.espnTakenMap = window.espnTakenMap || {};
window.espnRecentMoves = window.espnRecentMoves || [];

async function runEspnRelaySync() {
  const banner = document.getElementById('cookieAlertBanner');
  const bannerText = document.getElementById('cookieAlertText');
  const activityCard = document.getElementById('waiverActivityCard');
  const activityTitle = document.getElementById('waiverActivityTitle');
  const movesList = document.getElementById('waiverMovesList');

  try {
    const res = await fetch('http://127.0.0.1:11435/espn-state', {
      cache: 'no-store',
      targetAddressSpace: 'loopback'
    });
    const data = await res.json();

    if (!res.ok || !data.ok) {
      if (banner && bannerText) {
        banner.classList.remove('hidden');
        banner.style.display = 'flex';
        bannerText.innerHTML = data.error_code === 'COOKIE_EXPIRED'
          ? `⚠️ ESPN rejected your session cookie (${data.error || '401/403'}). Copy a fresh <code>espn_s2</code> from <strong>fantasy.espn.com</strong> → F12 → Application → Cookies into <code>espn_relay.py</code> and click Re-Check.`
          : `⚠️ ESPN Relay error: <code>${data.error || 'Unknown error'}</code>`;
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
      dbStatus.textContent = `${data.league_name || 'ESPN League'} synced · ${Object.keys(window.espnTakenMap).length} rostered`;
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
      bannerText.innerHTML = `⚠️ Could not reach local ESPN relay (<code>${err.message}</code>). Make sure <code>espn_relay.py</code> is running and <strong>Apps on device</strong> is enabled in site permissions, then click Re-Check.`;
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
    // Chip format: "RB Sean Tucker (TB) · +4,721,904"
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
  // Watch trendingList so whenever renderWire() redraws chips, ownership tags stay attached
  const trendEl = document.getElementById('trendingList');
  if (trendEl) {
    const obs = new MutationObserver(() => decorateChipsWithOwnership());
    obs.observe(trendEl, { childList: true });
  }

  document.getElementById('refreshBtn')?.addEventListener('click', () => {
    setTimeout(runEspnRelaySync, 400);
  });

  document.getElementById('recheckCookieBtn')?.addEventListener('click', () => {
    runEspnRelaySync();
  });

  document.getElementById('toggleMovesBtn')?.addEventListener('click', () => {
    document.getElementById('waiverMovesList')?.classList.toggle('hidden');
  });

  setTimeout(runEspnRelaySync, 800);
});