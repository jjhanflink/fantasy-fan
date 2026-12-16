const OLLAMA_URL = 'http://localhost:11434/api/chat';
const FANTASY_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let cachedArticles = [];
let cachedTrending = [];
let cachedPlayersMap = {};
let activePlatform = localStorage.getItem('ff_platform') || 'ESPN';
let filmChatHistory = [];
let activeAbortController = null;

// Platform Switcher (ESPN vs. Sleeper)
const platBtns = document.querySelectorAll('.plat-btn');
function applyPlatformUI() {
  platBtns.forEach((b) => b.classList.toggle('active', b.dataset.platform === activePlatform));
  document.getElementById('trendingTitle').textContent =
    activePlatform === 'ESPN'
      ? 'Hot Waiver Pickups (Market Velocity · ESPN Mode)'
      : 'Trending Waiver Adds (24h · Sleeper)';
  document.getElementById('syncCardTitle').textContent = `Connect ${activePlatform} League`;
  document.getElementById('leagueIdInput').placeholder =
    activePlatform === 'ESPN'
      ? 'Enter Public ESPN League ID (e.g. 387659)...'
      : 'Enter Sleeper League ID (e.g. 1048291048)...';
  document.getElementById('syncCardHint').textContent =
    activePlatform === 'ESPN'
      ? 'Imports public ESPN league size, roster slots, and custom scoring multipliers automatically.'
      : 'Imports Sleeper league size, roster positions, and custom scoring settings via Sleeper public API.';
}
platBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    activePlatform = btn.dataset.platform;
    localStorage.setItem('ff_platform', activePlatform);
    applyPlatformUI();
  });
});
applyPlatformUI();

// Persist inputs locally
const customRulesInput = document.getElementById('customRulesInput');
const leagueIdInput = document.getElementById('leagueIdInput');
const myConfirmedPicks = document.getElementById('myConfirmedPicks');
const teamNameInput = document.getElementById('teamNameInput');
const rosterInput = document.getElementById('rosterInput');
const filterToggle = document.getElementById('filterToggle');

customRulesInput.value = localStorage.getItem('ff_custom_rules') || '';
leagueIdInput.value = localStorage.getItem('ff_league_id') || '';
myConfirmedPicks.value = localStorage.getItem('ff_confirmed_picks') || '';
teamNameInput.value = localStorage.getItem('ff_team_name') || 'The Team of Crashouts';
rosterInput.value = localStorage.getItem('ff_roster') || '';

customRulesInput.addEventListener('input', () => localStorage.setItem('ff_custom_rules', customRulesInput.value));
leagueIdInput.addEventListener('input', () => localStorage.setItem('ff_league_id', leagueIdInput.value));
myConfirmedPicks.addEventListener('input', () => localStorage.setItem('ff_confirmed_picks', myConfirmedPicks.value));
teamNameInput.addEventListener('input', () => localStorage.setItem('ff_team_name', teamNameInput.value));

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

// Import League Settings & Commissioner Rules
document.getElementById('fetchLeagueBtn').addEventListener('click', async () => {
  const id = leagueIdInput.value.trim();
  const statusEl = document.getElementById('leagueSyncStatus');
  if (!id) {
    statusEl.textContent = 'Enter a League ID first.';
    return;
  }
  statusEl.textContent = `Fetching ${activePlatform} league rules...`;

  try {
    if (activePlatform === 'Sleeper') {
      const res = await fetch(`https://api.sleeper.app/v1/league/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error(`Sleeper returned ${res.status}`);
      const lg = await res.json();
      if (!lg || !lg.settings) throw new Error('League not found.');

      document.getElementById('teamCountSelect').value = String(lg.total_rosters || 12);
      const rec = lg.scoring_settings?.rec ?? 1;
      document.getElementById('scoringSelect').value = rec === 1 ? 'PPR' : rec === 0.5 ? 'Half-PPR' : 'Standard';

      const slots = (lg.roster_positions || []).filter((p) => p !== 'BN').join(', ');
      const passTd = lg.scoring_settings?.pass_td ?? 4;
      const teBonus = lg.scoring_settings?.bonus_rec_te ?? 0;
      const summary =
        `League: ${lg.name} (${lg.total_rosters}-Team Sleeper)\n` +
        `Starting Lineup: ${slots}\n` +
        `Scoring: ${rec} PPR | Pass TD: ${passTd} pts | TE Rec Bonus: +${teBonus} pts`;
      customRulesInput.value = summary;
      localStorage.setItem('ff_custom_rules', summary);
      statusEl.textContent = `Imported "${lg.name}" rules successfully.`;
    } else {
      const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/2026/segments/0/leagues/${encodeURIComponent(id)}?view=mSettings`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`ESPN returned ${res.status} (private leagues require cookie auth or pasting rules below).`);
      const data = await res.json();
      const s = data.settings || {};
      const size = s.size || 12;
      document.getElementById('teamCountSelect').value = String(size);

      const items = s.scoringSettings?.scoringItems || [];
      const recItem = items.find((i) => i.statId === 53);
      const recPts = recItem ? recItem.points : 0;
      document.getElementById('scoringSelect').value = recPts >= 1 ? 'PPR' : recPts >= 0.5 ? 'Half-PPR' : 'Standard';

      const passTdItem = items.find((i) => i.statId === 4);
      const summary =
        `League: ${s.name || 'ESPN League'} (${size}-Team ESPN)\n` +
        `Reception Points: ${recPts} PPR | Pass TD: ${passTdItem ? passTdItem.points : 4} pts\n` +
        `Custom Scoring Items Active: ${items.length}`;
      customRulesInput.value = summary;
      localStorage.setItem('ff_custom_rules', summary);
      statusEl.textContent = `Imported "${s.name || id}" ESPN settings.`;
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
      options: {
        num_predict: 650,
        temperature: 0.25,
      },
      messages,
    }),
  });

  if (!res.ok) throw new Error(`Ollama returned ${res.status} (is ${model} running?)`);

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

// Fetch & cache live NFL players (supports forceRefresh)
async function getPlayersMap(forceRefresh = false) {
  const dbStatus = document.getElementById('dbStatus');
  const cachedTime = Number(localStorage.getItem('ff_players_v2_ts') || 0);
  const cachedData = localStorage.getItem('ff_players_v2_map');

  if (!forceRefresh && cachedData && Date.now() - cachedTime < 24 * 60 * 60 * 1000) {
    cachedPlayersMap = JSON.parse(cachedData);
    if (dbStatus) dbStatus.textContent = `NFL DB synced ${new Date(cachedTime).toLocaleDateString()}`;
    return cachedPlayersMap;
  }

  if (dbStatus) dbStatus.textContent = 'Syncing live Sleeper NFL DB...';
  const res = await fetch('https://api.sleeper.app/v1/players/nfl');
  const allPlayers = await res.json();
  const slim = {};
  for (const [id, p] of Object.entries(allPlayers)) {
    if (p.active && FANTASY_POSITIONS.has(p.position)) {
      slim[id] = {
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
  localStorage.setItem('ff_players_v2_map', JSON.stringify(slim));
  localStorage.setItem('ff_players_v2_ts', String(now));
  cachedPlayersMap = slim;
  if (dbStatus) dbStatus.textContent = `NFL DB updated ${new Date(now).toLocaleTimeString()}`;
  return slim;
}

document.getElementById('refreshDbBtn').addEventListener('click', () => getPlayersMap(true));

// Match verified NFL players mentioned in any text
function extractVerifiedPlayers(rawText) {
  if (Object.keys(cachedPlayersMap).length === 0) {
    const cachedData = localStorage.getItem('ff_players_v2_map');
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
      if (matches.length >= 160) break;
    }
  }
  return matches;
}

// Post-response Hallucination Scanner: checks capitalized First Last names against live Sleeper DB
function verifyAiResponseNames(aiText) {
  if (Object.keys(cachedPlayersMap).length === 0) return null;
  const knownLower = new Set(Object.values(cachedPlayersMap).map((p) => p.name.toLowerCase()));
  const ignorePhrases = new Set([
    'Overall Grade', 'Roster Identity', 'Best Steals', 'Key Snipe', 'Top Takeaways',
    'Fantasy Fan', 'Film Room', 'Steady Wins', 'Pre-Week', 'Season Retrospective',
    'Super Bowl', 'Pro Bowl', 'Draft Board', 'League Size', 'Running Back',
    'Wide Receiver', 'Tight End', 'Quarterback', 'Waiver Wire', 'Red Zone',
  ]);

  const regex = /\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}(?:\s+(?:Jr\.|Sr\.|II|III))?)\b/g;
  const unverified = new Set();
  let match;
  while ((match = regex.exec(aiText)) !== null) {
    const candidate = match[1].trim();
    if (ignorePhrases.has(candidate)) continue;
    const normalized = candidate.replace(/\s+(Jr\.|Sr\.|II|III)$/i, '').toLowerCase();
    if (!knownLower.has(candidate.toLowerCase()) && !knownLower.has(normalized)) {
      unverified.add(candidate);
    }
  }
  return Array.from(unverified);
}

// Downscale + grayscale-enhance PNG in browser canvas so OCR runs fast & crisp
async function preprocessImageForOCR(file) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 2200;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.filter = 'grayscale(100%) contrast(135%)';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({
        previewUrl: img.src,
        ocrCanvas: canvas,
      });
    };
    img.src = URL.createObjectURL(file);
  });
}

// Compress raw OCR/PDF text into separated JSON: myTeam vs other15Teams
function buildCompressedDraftJSON(rawText, sourceLabel) {
  const myTeamName = teamNameInput.value.trim() || 'My Team';
  const myConfirmedList = extractVerifiedPlayers(myConfirmedPicks.value);
  const myConfirmedNames = new Set(myConfirmedList.map((p) => p.name));

  // Scan full board for all verified players, separating user's roster from the rest of the league
  const allBoardPlayers = extractVerifiedPlayers(rawText);
  const otherTeamsPool = allBoardPlayers.filter((p) => !myConfirmedNames.has(p.name));

  // Also grab any OCR lines directly mentioning the user's team name
  const teamKeyword = myTeamName.toLowerCase();
  const teamMatchedLines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.toLowerCase().includes(teamKeyword))
    .slice(0, 25);

  return JSON.stringify(
    {
      source: sourceLabel,
      platform: activePlatform,
      leagueSize: Number(document.getElementById('teamCountSelect').value),
      scoring: document.getElementById('scoringSelect').value,
      myTeam: {
        teamName: myTeamName,
        confirmedRoster: myConfirmedList.length ? myConfirmedList : myConfirmedPicks.value.trim(),
        ocrTeamLines: teamMatchedLines,
      },
      otherTeamsDraftedPool: otherTeamsPool,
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
  const format = `${document.getElementById('teamCountSelect').value}-Team ${document.getElementById('scoringSelect').value} (${activePlatform})`;

  return (
    `=== LEAGUE & TEAM IDENTITY ===\n` +
    `User Team Name: "${myTeam}" | Format: ${format}\n` +
    `Commissioner Rules: ${rules || 'Standard rules'}\n` +
    (confirmed ? `USER'S CONFIRMED ROSTER ("${myTeam}"): ${confirmed}\n` : '') +
    `=== LIVE 2026 NFL VERIFIED DATABASE (${new Date().toLocaleDateString()}) ===\n` +
    (verified.length
      ? `Verified Active Players: ${verified.slice(0, 75).map((p) => `${p.name} (${p.pos}, ${p.team}, ${p.status})`).join('; ')}\n`
      : '') +
    `STRICT GROUNDING RULES:\n` +
    `1. Only grade "${myTeam}" using players in myTeam / USER'S CONFIRMED ROSTER. Players in otherTeamsDraftedPool belong to the other 15 teams.\n` +
    `2. NEVER recommend, name, or invent any player who is not explicitly listed in Verified Active Players above.`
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
      const p = playersMap[t.player_id] || { name: `Player #${t.player_id}`, pos: '?', team: 'NFL' };
      return { ...p, count: t.count };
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
      chip.innerHTML = `<span>${p.pos}</span> `;
      chip.appendChild(document.createTextNode(`${p.name} (${p.team}) · +${p.count.toLocaleString()}`));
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
      h3.textContent = a.headline;

      const p = document.createElement('p');
      p.textContent = a.description || '';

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
                  `You are Fantasy Fan (${activePlatform} 2026 co-pilot). Give read-only advice (user decides). ` +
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

// --- TAB 2: PNG/PDF-TO-JSON PARSER + FAST FILM ROOM CHAT ---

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

function attachVerificationBadge(badgeEl, aiText) {
  const flagged = verifyAiResponseNames(aiText);
  if (!flagged) return;
  badgeEl.classList.remove('hidden');
  if (flagged.length === 0) {
    badgeEl.style.color = '#22c55e';
    badgeEl.textContent = '✓ Live Sleeper DB Check: All player names verified active.';
  } else {
    badgeEl.style.color = '#f59e0b';
    badgeEl.textContent = `⚠ Fact-Check Warning: Unverified/hallucinated name(s) detected: ${flagged.join(', ')}`;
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
  filmChatHistory = [];
  filmChatThread.innerHTML = '';
  document.getElementById('filmOutputCard').classList.add('hidden');
});

boardFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    imagePreviewWrap.classList.add('hidden');
    fileStatus.textContent = 'Parsing PDF into structured 16-team JSON...';
    try {
      const arrayBuf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
      let extracted = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        extracted += content.items.map((it) => it.str).join(' ') + '\n';
      }
      const compressedJson = buildCompressedDraftJSON(extracted, `PDF (${pdf.numPages} pages): ${file.name}`);
      document.getElementById('draftInput').value = compressedJson;
      fileStatus.textContent = `Compressed ${pdf.numPages}-page PDF into structured JSON (${compressedJson.length} chars).`;
    } catch (err) {
      fileStatus.textContent = 'Could not read PDF: ' + err.message;
    }
  } else if (file.type.startsWith('image/')) {
    fileStatus.textContent = 'Downscaling PNG & running local OCR to separate your team from the other 15 teams...';
    try {
      const { previewUrl, ocrCanvas } = await preprocessImageForOCR(file);
      imagePreview.src = previewUrl;
      imagePreviewWrap.classList.remove('hidden');

      if (!window.Tesseract) {
        throw new Error('OCR library still loading — wait 2 seconds and re-select the image.');
      }

      const result = await Tesseract.recognize(ocrCanvas, 'eng', {
        logger: (m) => {
          if (m.status === 'recognizing text') {
            fileStatus.textContent = `Parsing PNG to JSON: ${Math.round((m.progress || 0) * 100)}%...`;
          }
        },
      });

      const compressedJson = buildCompressedDraftJSON(result.data.text || '', `PNG Screenshot: ${file.name}`);
      document.getElementById('draftInput').value = compressedJson;
      fileStatus.textContent = `Done! Separated "${teamNameInput.value}" from the rest of the board (${compressedJson.length} chars).`;
    } catch (err) {
      fileStatus.textContent = 'PNG parse note: ' + err.message;
    }
  }
});

document.getElementById('loadSampleBtn').addEventListener('click', () => {
  const teams = Number(document.getElementById('teamCountSelect').value);
  const myTeam = teamNameInput.value.trim() || 'The Team of Crashouts';
  document.getElementById('draftInput').value = JSON.stringify(
    {
      platform: activePlatform,
      leagueSize: teams,
      scoring: document.getElementById('scoringSelect').value,
      myTeam: {
        teamName: myTeam,
        confirmedRoster: [
          'Saquon Barkley (RB, PHI)',
          'Brock Bowers (TE, LV)',
          'Jaylen Waddle (WR, DEN)',
          'David Montgomery (RB, HOU)',
          'Brian Thomas Jr. (WR, JAX)',
          'Jonathon Brooks (RB, CAR)',
          'Chris Godwin (WR, TB)',
          'Tyler Allgeier (RB, ATL)',
          'Keenan Allen (WR, SF)',
          'Adonai Mitchell (WR, IND)',
          'Giants D/ST (DEF, NYG)',
          'Darren Waller (TE, NYG)',
          'Baker Mayfield (QB, TB)',
          'Will Lutz (K, DEN)',
          'Jaydon Blue (RB, FA)',
        ],
      },
      otherTeamsDraftedPool: [
        'Jahmyr Gibbs (RB, DET)',
        'Drake London (WR, ATL)',
        'Tee Higgins (WR, CIN)',
        'Jaxon Smith-Njigba (WR, SEA)',
      ],
    },
    null,
    2
  );
});

document.getElementById('analyzeDraftBtn').addEventListener('click', async () => {
  const btn = document.getElementById('analyzeDraftBtn');
  const card = document.getElementById('filmOutputCard');
  const draftText = document.getElementById('draftInput').value.trim();
  const confirmedText = myConfirmedPicks.value.trim();
  const myTeam = teamNameInput.value.trim() || 'The Team of Crashouts';

  if (!draftText && !confirmedText) {
    card.classList.remove('hidden');
    filmChatThread.innerHTML = '';
    appendChatBubble('assistant', 'Attach a PNG/PDF draft board or enter your picks first.');
    return;
  }

  if (activeAbortController) activeAbortController.abort();
  activeAbortController = new AbortController();

  const lens = document.getElementById('lensSelect').value;
  const lensInstruction =
    lens === 'retrospective'
      ? `Perspective: DECEMBER 2026 END-OF-SEASON RETROSPECTIVE. Evaluate "${myTeam}" based on actual 2026 NFL season performance, injuries (e.g. IR tags), and current teams—NOT pre-draft August hype.`
      : `Perspective: PRE-WEEK 1 DRAFT GRADE. Evaluate value vs. ADP and top 2 pre-Week 1 priorities.`;

  btn.disabled = true;
  btn.textContent = 'Streaming...';
  stopStreamBtn.classList.remove('hidden');
  card.classList.remove('hidden');
  filmChatThread.innerHTML = '';

  const liveContext = buildLiveNflContext(`${draftText} ${confirmedText}`);
  const userContent =
    `${liveContext}\n\n` +
    (draftText ? `Structured Draft JSON:\n${draftText}\n\n` : '') +
    `Evaluate "${myTeam}" in context of the entire ${document.getElementById('teamCountSelect').value}-team board.`;

  filmChatHistory = [
    {
      role: 'system',
      content:
        `You are the Fantasy Fan Film Room coach (${activePlatform} 2026). ${lensInstruction} ` +
        `CRITICAL: Only evaluate "${myTeam}" on players in myTeam / USER'S CONFIRMED ROSTER. Use otherTeamsDraftedPool only to judge positional scarcity across the other 15 teams. ` +
        `NEVER mention or recommend any player not listed in Verified Active Players. ` +
        `Structure cleanly with: **Overall Grade & Roster Identity**, **Best Steals**, **Reaches / Busts**, **League Context (Other 15 Teams)**, and **Top 2 Next Moves**. Keep under 350 words.`,
    },
    { role: 'user', content: userContent },
  ];

  const { body: assistantBody, badge } = appendChatBubble('assistant', `Analyzing "${myTeam}" against the 16-team board...`);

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
    attachVerificationBadge(badge, reply);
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
  const { body: assistantBody, badge } = appendChatBubble('assistant', 'Updating...');

  const extraContext = buildLiveNflContext(text);
  filmChatHistory.push({
    role: 'user',
    content: `${text}\n\n[Live Grounding Check]\n${extraContext}`,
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
    attachVerificationBadge(badge, reply);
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

loadWire();
setInterval(loadWire, 2 * 60 * 1000);
