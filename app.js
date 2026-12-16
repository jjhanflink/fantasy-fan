const OLLAMA_URL = 'http://localhost:11434/api/chat';
const FANTASY_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let cachedArticles = [];
let cachedTrending = [];
let cachedPlayersMap = {};
let attachedImageBase64 = null;
let activePlatform = localStorage.getItem('ff_platform') || 'ESPN';
let filmChatHistory = [];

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
const rosterInput = document.getElementById('rosterInput');
const filterToggle = document.getElementById('filterToggle');

customRulesInput.value = localStorage.getItem('ff_custom_rules') || '';
leagueIdInput.value = localStorage.getItem('ff_league_id') || '';
myConfirmedPicks.value = localStorage.getItem('ff_confirmed_picks') || '';
rosterInput.value = localStorage.getItem('ff_roster') || '';

customRulesInput.addEventListener('input', () => localStorage.setItem('ff_custom_rules', customRulesInput.value));
leagueIdInput.addEventListener('input', () => localStorage.setItem('ff_league_id', leagueIdInput.value));
myConfirmedPicks.addEventListener('input', () => localStorage.setItem('ff_confirmed_picks', myConfirmedPicks.value));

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

// Multi-turn streaming Ollama helper (accepts full messages[] history)
async function streamOllamaChat(messages, onChunk) {
  const model = document.getElementById('modelSelect').value || 'gemma3:4b';
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: true,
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

// Cache live NFL players (24h)
async function getPlayersMap() {
  const cachedTime = Number(localStorage.getItem('ff_players_v2_ts') || 0);
  const cachedData = localStorage.getItem('ff_players_v2_map');
  if (cachedData && Date.now() - cachedTime < 24 * 60 * 60 * 1000) {
    cachedPlayersMap = JSON.parse(cachedData);
    return cachedPlayersMap;
  }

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
  localStorage.setItem('ff_players_v2_map', JSON.stringify(slim));
  localStorage.setItem('ff_players_ts', String(Date.now()));
  cachedPlayersMap = slim;
  return slim;
}

function buildLiveNflContext(textToScan) {
  const lower = (textToScan || '').toLowerCase();
  const matchedFacts = [];
  const seenNames = new Set();

  for (const p of Object.values(cachedPlayersMap)) {
    if (!p.name || p.name.length < 4) continue;
    if (lower.includes(p.name.toLowerCase()) && !seenNames.has(p.name)) {
      seenNames.add(p.name);
      const meta = [p.pos, p.team, p.depth, p.exp, `Status: ${p.injury}`].filter(Boolean).join(', ');
      matchedFacts.push(`- ${p.name} (${meta})`);
      if (matchedFacts.length >= 45) break;
    }
  }

  const rules = customRulesInput.value.trim();
  const confirmed = myConfirmedPicks.value.trim();
  const format = `${document.getElementById('teamCountSelect').value}-Team ${document.getElementById('scoringSelect').value} (${activePlatform})`;

  return (
    `=== LEAGUE & COMMISSIONER RULES ===\n` +
    `Platform & Format: ${format}\n` +
    `Special Commissioner Rules:\n${rules || 'Standard rules (no custom overrides provided).'}\n` +
    (confirmed ? `CONFIRMED USER PICKS (GROUND TRUTH — DO NOT CONTRADICT): ${confirmed}\n` : '') +
    `=== LIVE 2026 NFL GROUNDING DATA (${new Date().toLocaleDateString()}) ===\n` +
    (matchedFacts.length ? `Verified Active NFL Players:\n${matchedFacts.join('\n')}\n` : '') +
    `ANTI-HALLUCINATION RULE: Never guess blurry text on a draft image. If a name is unclear, rely on the Confirmed User Picks above and Verified Active NFL Players.`
  );
}

// Fetch live data
async function loadWire() {
  const status = document.getElementById('wireStatus');
  status.textContent = 'Syncing...';
  try {
    const [playersMap, newsRes, trendRes] = await Promise.all([
      getPlayersMap(),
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
        resultBox.textContent = `Checking ${activePlatform} impact & commissioner rules...`;
        try {
          const liveContext = buildLiveNflContext(`${a.headline} ${a.description || ''} ${rosterInput.value}`);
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

// --- TAB 2: MULTI-TURN DRAFT FILM ROOM ---

const boardFileInput = document.getElementById('boardFileInput');
const fileStatus = document.getElementById('fileStatus');
const imagePreviewWrap = document.getElementById('imagePreviewWrap');
const imagePreview = document.getElementById('imagePreview');
const filmChatThread = document.getElementById('filmChatThread');

function appendChatBubble(role, initialText) {
  const bubble = document.createElement('div');
  bubble.className = `chat-msg ${role}`;

  const label = document.createElement('span');
  label.className = 'chat-role';
  label.textContent = role === 'user' ? 'You' : 'Fantasy Fan Film Room';

  const body = document.createElement('div');
  body.textContent = initialText;

  bubble.append(label, body);
  filmChatThread.appendChild(bubble);
  filmChatThread.scrollTop = filmChatThread.scrollHeight;
  return body;
}

document.getElementById('clearFileBtn').addEventListener('click', () => {
  attachedImageBase64 = null;
  boardFileInput.value = '';
  imagePreviewWrap.classList.add('hidden');
  fileStatus.textContent = '';
});

document.getElementById('resetChatBtn').addEventListener('click', () => {
  filmChatHistory = [];
  filmChatThread.innerHTML = '';
  document.getElementById('filmOutputCard').classList.add('hidden');
});

boardFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    attachedImageBase64 = null;
    imagePreviewWrap.classList.add('hidden');
    fileStatus.textContent = 'Extracting text from PDF...';
    try {
      const arrayBuf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
      let extracted = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        extracted += `--- Page ${i} ---\n` + content.items.map((it) => it.str).join(' ') + '\n\n';
      }
      document.getElementById('draftInput').value = extracted.trim();
      fileStatus.textContent = `Loaded ${pdf.numPages} page(s) from ${file.name}.`;
    } catch (err) {
      fileStatus.textContent = 'Could not read PDF: ' + err.message;
    }
  } else if (file.type.startsWith('image/')) {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      attachedImageBase64 = dataUrl.split(',')[1];
      imagePreview.src = dataUrl;
      imagePreviewWrap.classList.remove('hidden');
      fileStatus.textContent = `Attached ${file.name}. Tip: Add late-round picks in "Your Confirmed Picks" above so small names aren't misread.`;
    };
    reader.readAsDataURL(file);
  }
});

document.getElementById('loadSampleBtn').addEventListener('click', () => {
  const teams = Number(document.getElementById('teamCountSelect').value);
  const myPick = Math.max(2, teams - 4);
  const r2Pick = teams - myPick + 1;
  const pad = (n) => String(n).padStart(2, '0');

  document.getElementById('draftInput').value =
    `1.${pad(myPick - 1)} (Rival): Jahmyr Gibbs (RB)\n` +
    `1.${pad(myPick)} (Me): Saquon Barkley (RB)\n` +
    `2.${pad(Math.max(1, r2Pick - 1))} (Rival): Drake London (WR)\n` +
    `2.${pad(r2Pick)} (Me): Brock Bowers (TE)\n` +
    `3.${pad(myPick)} (Me): Jaylen Waddle (WR)\n` +
    `4.${pad(r2Pick)} (Me): David Montgomery (RB)\n` +
    `5.${pad(myPick)} (Me): Brian Thomas Jr. (WR)\n` +
    `14.${pad(r2Pick)} (Me): Baker Mayfield (QB)\n` +
    `15.${pad(myPick)} (Me): Will Lutz (K)`;
});

// Start initial Film Room session
document.getElementById('analyzeDraftBtn').addEventListener('click', async () => {
  const btn = document.getElementById('analyzeDraftBtn');
  const card = document.getElementById('filmOutputCard');
  const draftText = document.getElementById('draftInput').value.trim();
  const confirmedText = myConfirmedPicks.value.trim();

  if (!draftText && !attachedImageBase64 && !confirmedText) {
    card.classList.remove('hidden');
    filmChatThread.innerHTML = '';
    appendChatBubble('assistant', 'Paste a draft log, enter your confirmed picks, or attach a PNG/PDF draft board first.');
    return;
  }

  const lens = document.getElementById('lensSelect').value;
  const lensInstruction =
    lens === 'retrospective'
      ? `Perspective: DECEMBER 2026 END-OF-SEASON RETROSPECTIVE. Evaluate picks based on actual 2026 NFL outcomes, breakout hits, busts, injuries, and waiver/free-agent status—NOT pre-draft August hype. End with "Offseason / Keeper Takeaways" instead of Pre-Week 1 advice.`
      : `Perspective: PRE-WEEK 1 DRAFT GRADE. Evaluate value vs. ADP, roster construction, and top 2 pre-Week 1 priorities.`;

  btn.disabled = true;
  btn.textContent = 'Streaming Film Room...';
  card.classList.remove('hidden');
  filmChatThread.innerHTML = '';

  const liveContext = buildLiveNflContext(`${draftText} ${confirmedText} ${rosterInput.value}`);
  const userContent =
    `${liveContext}\n\n` +
    (draftText ? `Draft Log:\n${draftText}\n\n` : '') +
    `Analyze my draft and be ready for follow-up corrections and clarifications.`;

  const initialUserMsg = { role: 'user', content: userContent };
  if (attachedImageBase64) initialUserMsg.images = [attachedImageBase64];

  filmChatHistory = [
    {
      role: 'system',
      content:
        `You are the Fantasy Fan Film Room coach (${activePlatform} 2026)—an interactive, conversational fantasy analyst. ` +
        `${lensInstruction} ` +
        `Structure your initial review cleanly with: **Overall Grade & Roster Identity**, **Best Steals**, **Reaches / Busts**, **Key Snipe & Counterfactual**, and **Top 2 Next Moves**. ` +
        `If the user corrects a player name, round, or real-world 2026 outcome in follow-up messages, immediately accept their ground truth and revise your evaluation.`,
    },
    initialUserMsg,
  ];

  const assistantBody = appendChatBubble('assistant', 'Reviewing your draft board...');

  try {
    const reply = await streamOllamaChat(filmChatHistory, (liveText) => {
      assistantBody.textContent = liveText;
      filmChatThread.scrollTop = filmChatThread.scrollHeight;
    });
    filmChatHistory.push({ role: 'assistant', content: reply });
  } catch (err) {
    assistantBody.textContent = `Error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run AI Film Room';
  }
});

// Send follow-up clarification / correction in the same Film Room thread
async function sendFollowup() {
  const input = document.getElementById('followupInput');
  const sendBtn = document.getElementById('sendFollowupBtn');
  const text = input.value.trim();
  if (!text) return;

  if (filmChatHistory.length === 0) {
    appendChatBubble('assistant', 'Click "Run AI Film Room" above first to start a session.');
    return;
  }

  input.value = '';
  sendBtn.disabled = true;
  sendBtn.textContent = 'Replying...';

  appendChatBubble('user', text);
  const assistantBody = appendChatBubble('assistant', 'Updating analysis with your clarification...');

  const extraContext = buildLiveNflContext(text);
  filmChatHistory.push({
    role: 'user',
    content: `${text}\n\n[Live Context Check]\n${extraContext}`,
  });

  try {
    const reply = await streamOllamaChat(filmChatHistory, (liveText) => {
      assistantBody.textContent = liveText;
      filmChatThread.scrollTop = filmChatThread.scrollHeight;
    });
    filmChatHistory.push({ role: 'assistant', content: reply });
  } catch (err) {
    assistantBody.textContent = `Error: ${err.message}`;
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send Reply';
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
