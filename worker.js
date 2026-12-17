const ESPN_DST_STAT_LABELS = {
  "89": "0 points allowed",
  "90": "1-6 points allowed",
  "91": "7-13 points allowed",
  "92": "14-17 points allowed",
  "93": "Blocked Punt/FG Return TD",
  "94": "Defensive/ST TD",
  "95": "Each Interception",
  "96": "Each Fumble Recovered",
  "97": "Blocked Kick",
  "98": "Each Safety",
  "99": "Each Sack",
  "101": "Kickoff Return TD",
  "102": "Punt Return TD",
  "103": "Interception Return TD",
  "104": "Fumble Return TD",
  "120": "Points Allowed",
  "121": "18-21 points allowed",
  "122": "22-27 points allowed",
  "123": "28-34 points allowed",
  "124": "35-45 points allowed",
  "125": "46+ points allowed",
  "127": "Total Yards Allowed",
  "128": "Under 100 total yards allowed",
  "129": "100-199 total yards allowed",
  "130": "200-299 total yards allowed",
  "131": "300-349 total yards allowed",
  "132": "350-399 total yards allowed",
  "133": "400-449 total yards allowed",
  "134": "450-499 total yards allowed",
  "135": "500-549 total yards allowed",
  "136": "550+ total yards allowed"
};
const POS_MAP = { 1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "D/ST" };
const NFL_TEAM_MAP = {
  1: "ATL", 2: "BUF", 3: "CHI", 4: "CIN", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET",
  9: "GB", 10: "TEN", 11: "IND", 12: "KC", 13: "LV", 14: "LAR", 15: "MIA", 16: "MIN",
  17: "NE", 18: "NO", 19: "NYG", 20: "NYJ", 21: "PHI", 22: "ARI", 23: "PIT", 24: "LAC",
  25: "SF", 26: "SEA", 27: "TB", 28: "WAS", 29: "CAR", 30: "JAX", 33: "BAL", 34: "HOU"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-ESPN-S2, X-ESPN-SWID"
        }
      });
    }

    if (url.pathname === "/api/espn") {
      const leagueId = (url.searchParams.get("leagueId") || "").trim();
      const season = (url.searchParams.get("season") || "2026").trim();
      const espnS2 = (request.headers.get("X-ESPN-S2") || env.ESPN_S2 || "").trim();
      let swid = (request.headers.get("X-ESPN-SWID") || env.ESPN_SWID || "").trim();

      if (!/^\d+$/.test(leagueId) || !/^\d{4}$/.test(season)) {
        return new Response(JSON.stringify({ ok: false, error: "Missing League ID" }), {
          status: 400,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }

      if (swid && !swid.startsWith("{")) {
        swid = `{${swid}}`;
      }

      const views = ["mTeam", "mRoster", "mSettings", "mTransactions2"]
        .map(v => `view=${v}`).join("&");
      const espnUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${leagueId}?${views}`;

      const headers = {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0"
      };
      if (espnS2 || swid) {
        headers["Cookie"] = `espn_s2=${espnS2}; SWID=${swid}`;
      }

      try {
        const espnResp = await fetch(espnUrl, { headers });
        if (espnResp.status === 401 || espnResp.status === 403) {
          return new Response(JSON.stringify({
            ok: false,
            error_code: "COOKIE_EXPIRED",
            error: "ESPN rejected SWID / espn_s2 (401/403). Paste fresh cookies and click Save & Sync."
          }), { status: 401, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
        }
        if (!espnResp.ok) {
          return new Response(JSON.stringify({
            ok: false,
            error: `ESPN API returned HTTP ${espnResp.status}`
          }), { status: espnResp.status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
        }

        const raw = await espnResp.json();
        const leagueName = raw?.settings?.name || `ESPN League ${leagueId}`;

        const teamMap = {};
        const teamsList = [];
        const takenPlayers = {};
        const playerNames = {};

        for (const t of (raw.teams || [])) {
          const ownerName = (t.name || `${t.location || ""} ${t.nickname || ""}`).trim() || `Team ${t.id}`;
          teamMap[t.id] = ownerName;

          const ov = t?.record?.overall || {};
          const record = (ov.wins != null && ov.losses != null)
            ? `${ov.wins}-${ov.losses}${ov.ties ? "-" + ov.ties : ""}`
            : "";

          const starters = [];
          const bench = [];
          const ir = [];

          for (const entry of (t?.roster?.entries || [])) {
            const p = entry?.playerPoolEntry?.player;
            if (!p || !p.fullName) continue;

            const fullName = p.fullName.trim();
            const lowerName = fullName.toLowerCase();
            takenPlayers[lowerName] = ownerName;
            if (lowerName.endsWith(" d/st")) {
              takenPlayers[lowerName.replace(" d/st", "").trim()] = ownerName;
            }
            playerNames[p.id] = fullName;

            const playerObj = {
              name: fullName,
              pos: POS_MAP[p.defaultPositionId] || "FLEX",
              slotId: entry.lineupSlotId,
              nflTeam: NFL_TEAM_MAP[p.proTeamId] || "FA",
              status: p.injuryStatus && p.injuryStatus !== "ACTIVE" ? p.injuryStatus : ""
            };

            if (entry.lineupSlotId === 20) {
              bench.push(playerObj);
            } else if (entry.lineupSlotId === 21) {
              ir.push(playerObj);
            } else {
              starters.push(playerObj);
            }
          }

          const slotRank = (p) => {
            const s = p.slotId;
            if (s === 0) return 1; // QB
            if (s === 2) return 2; // RB
            if (s === 4) return 3; // WR
            if (s === 6) return 4; // TE
            if (s === 23 || s === 3 || s === 5 || s === 7) return 5; // FLEX / OP
            if (s === 16) return 6; // D/ST
            if (s === 17) return 7; // K
            const posOrder = { QB: 1, RB: 2, WR: 3, TE: 4, FLEX: 5, "D/ST": 6, DEF: 6, K: 7 };
            return posOrder[p.pos] || 8;
          };
          starters.sort((a, b) => slotRank(a) - slotRank(b));

          teamsList.push({
            id: t.id,
            name: ownerName,
            record,
            starters,
            bench,
            ir
          });
        }

        const txList = (raw.transactions || [])
          .filter(tx => tx.status === "EXECUTED")
          .sort((a, b) => (b.processDate || b.proposedDate || 0) - (a.processDate || a.proposedDate || 0))
          .slice(0, 20);

        const missingIds = new Set();
        for (const tx of txList) {
          for (const item of (tx.items || [])) {
            if (item.playerId && !playerNames[item.playerId]) {
              missingIds.add(item.playerId);
            }
          }
        }

        // Parallelize dropped player name lookup + top 35 available free agents in this league
        const extraCalls = [];

        if (missingIds.size > 0) {
          const lookupUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/players?view=players_wl`;
          extraCalls.push(
            fetch(lookupUrl, {
              headers: {
                ...headers,
                "x-fantasy-filter": JSON.stringify({ players: { filterIds: { value: Array.from(missingIds) } } })
              }
            })
              .then(r => (r.ok ? r.json() : []))
              .then(playersData => {
                for (const p of (Array.isArray(playersData) ? playersData : [])) {
                  if (p && p.id && p.fullName) playerNames[p.id] = p.fullName.trim();
                }
              })
              .catch(() => {})
          );
        }

        let freeAgents = [];
        const faUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${leagueId}?view=kona_player_info`;
        const faFilter = JSON.stringify({
          players: {
            filterStatus: { value: ["FREEAGENT", "WAIVERS"] },
            filterSlotIds: { value: [0, 2, 4, 6, 16, 17, 23] },
            limit: 35,
            sortPercOwned: { sortPriority: 1, sortAsc: false }
          }
        });
        extraCalls.push(
          fetch(faUrl, { headers: { ...headers, "x-fantasy-filter": faFilter } })
            .then(r => (r.ok ? r.json() : null))
            .then(faRaw => {
              const list = faRaw?.players || [];
              const currentWeek = raw?.status?.currentMatchupPeriod || raw?.scoringPeriodId || 0;
              freeAgents = list
                .map(entry => {
                  const p = entry?.player;
                  if (!p || !p.fullName) return null;
                  const own = p.ownership || {};
                  const statsArr = Array.isArray(p.stats) ? p.stats : [];
                  const pickStat = (sourceId, splitId, weekMatch) => {
                    const hit = statsArr.find(s =>
                      s.statSourceId === sourceId &&
                      s.statSplitTypeId === splitId &&
                      (weekMatch ? s.scoringPeriodId === currentWeek : true) &&
                      typeof s.appliedTotal === "number"
                    );
                    return hit ? Number(hit.appliedTotal.toFixed(1)) : null;
                  };
                  return {
                    id: p.id,
                    name: p.fullName.trim(),
                    pos: POS_MAP[p.defaultPositionId] || "FLEX",
                    nflTeam: NFL_TEAM_MAP[p.proTeamId] || "FA",
                    status: p.injuryStatus && p.injuryStatus !== "ACTIVE" ? p.injuryStatus : "ACTIVE",
                    pctOwned: typeof own.percentOwned === "number" ? Number(own.percentOwned.toFixed(1)) : 0,
                    pctChange: typeof own.percentChange === "number" ? Number(own.percentChange.toFixed(1)) : 0,
                    seasonActual: pickStat(0, 0, false),
                    seasonProjected: pickStat(1, 0, false),
                    weekActual: currentWeek ? pickStat(0, 1, true) : null,
                    weekProjected: currentWeek ? pickStat(1, 1, true) : null,
                    week: currentWeek || null
                  };
                })
                .filter(Boolean);
            })
            .catch(() => {})
        );

        await Promise.all(extraCalls);

        const recentMoves = [];
        for (const tx of txList) {
          const teamName = teamMap[tx.teamId] || `Team ${tx.teamId}`;
          const adds = [];
          const drops = [];
          for (const item of (tx.items || [])) {
            const pName = playerNames[item.playerId] || `Player #${item.playerId}`;
            if (item.type === "ADD" || item.type === "WAIVER") adds.push(pName);
            if (item.type === "DROP") drops.push(pName);
            if (item.type === "TRADE") adds.push(`${pName} (Trade)`);
          }
          if (adds.length || drops.length) {
            const parts = [];
            if (adds.length) parts.push(`added ${adds.join(", ")}`);
            if (drops.length) parts.push(`dropped ${drops.join(", ")}`);
            recentMoves.push(`${teamName} ${parts.join(" & ")}`);
          }
        }

        return new Response(JSON.stringify({
          ok: true,
          league_name: leagueName,
          taken_players: takenPlayers,
          recent_moves: recentMoves,
          teams: teamsList,
          free_agents: freeAgents
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return new Response(JSON.stringify({
          ok: false,
          error: err.message || "Worker fetch failed"
        }), { status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
      }
    }

            if (url.pathname === "/api/espn-draft") {
      const leagueId = (url.searchParams.get("leagueId") || "").trim();
      const season = (url.searchParams.get("season") || "2026").trim();
      const espnS2 = (request.headers.get("X-ESPN-S2") || env.ESPN_S2 || "").trim();
      let swid = (request.headers.get("X-ESPN-SWID") || env.ESPN_SWID || "").trim();

      if (!/^\d+$/.test(leagueId) || !/^\d{4}$/.test(season)) {
        return new Response(JSON.stringify({ ok: false, error: "Missing leagueId" }), {
          status: 400,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
      if (swid && !swid.startsWith("{")) swid = `{${swid}}`;

      const headers = {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0"
      };
      if (espnS2 || swid) {
        headers["Cookie"] = `espn_s2=${espnS2}; SWID=${swid}`;
      }

      try {
        const espnUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${leagueId}?view=mDraftDetail&view=mTeam&view=mSettings`;
        const resp = await fetch(espnUrl, { headers });
        if (!resp.ok) {
          return new Response(JSON.stringify({ ok: false, error: `ESPN API returned HTTP ${resp.status}` }), {
            status: resp.status,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }

        const raw = await resp.json();
        const picksRaw = raw?.draftDetail?.picks || [];
        const leagueSize = raw?.settings?.size || (raw.teams || []).length || 16;
        const leagueName = raw?.settings?.name || `ESPN League ${leagueId}`;

        // Map owner IDs to display names
        const memberMap = {};
        for (const m of (raw.members || [])) {
          const full = `${m.firstName || ""} ${m.lastName || ""}`.trim();
          memberMap[m.id] = full || m.displayName || m.id;
        }

        // Map team IDs to team name + owner name
        const teamMap = {};
        for (const t of (raw.teams || [])) {
          const name = (t.name || `${t.location || ""} ${t.nickname || ""}`).trim() || `Team ${t.id}`;
          const ownerIds = t.owners || (t.primaryOwner ? [t.primaryOwner] : []);
          const ownerName = ownerIds.map(id => memberMap[id]).filter(Boolean).join(", ");
          teamMap[t.id] = { id: t.id, name, owner: ownerName };
        }

        // Collect all drafted player IDs and resolve names/positions/teams in one call
        const allIds = Array.from(new Set(picksRaw.map(p => p.playerId).filter(Boolean)));
        const playerInfo = {};

        if (allIds.length > 0) {
          const lookupUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/players?view=players_wl`;
          const lookupResp = await fetch(lookupUrl, {
            headers: {
              ...headers,
              "x-fantasy-filter": JSON.stringify({ players: { filterIds: { value: allIds } } })
            }
          });
          if (lookupResp.ok) {
            const pList = await lookupResp.json();
            for (const p of (Array.isArray(pList) ? pList : [])) {
              if (!p || !p.id) continue;
              playerInfo[p.id] = {
                name: (p.fullName || `Player #${p.id}`).trim(),
                pos: POS_MAP[p.defaultPositionId] || "FLEX",
                nflTeam: NFL_TEAM_MAP[p.proTeamId] || "FA"
              };
            }
          }
        }

        const picks = picksRaw
          .sort((a, b) => (a.overallPickNumber || 0) - (b.overallPickNumber || 0))
          .map(pk => {
            const tInfo = teamMap[pk.teamId] || { name: `Team ${pk.teamId}`, owner: "" };
            const pInfo = playerInfo[pk.playerId] || { name: `Player #${pk.playerId}`, pos: "FLEX", nflTeam: "FA" };
            return {
              overall: pk.overallPickNumber,
              round: pk.roundId,
              roundPick: pk.roundPickNumber,
              teamId: pk.teamId,
              teamName: tInfo.name,
              ownerName: tInfo.owner,
              player: pInfo.name,
              pos: pInfo.pos,
              nflTeam: pInfo.nflTeam
            };
          });

        return new Response(JSON.stringify({
          ok: true,
          league_name: leagueName,
          league_size: leagueSize,
          teams: Object.values(teamMap),
          picks
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message || "Draft fetch failed" }), {
          status: 500,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
    }

    if (url.pathname === "/api/espn-dst") {
      const leagueId = (url.searchParams.get("leagueId") || "").trim();
      const season = (url.searchParams.get("season") || "2026").trim();
      const rawTeam = (url.searchParams.get("team") || "").trim().toUpperCase(); const teamAbbr = ({ WSH: "WAS", JAC: "JAX", LA: "LAR" }[rawTeam] || rawTeam);
      const espnS2 = (request.headers.get("X-ESPN-S2") || env.ESPN_S2 || "").trim();
      let swid = (request.headers.get("X-ESPN-SWID") || env.ESPN_SWID || "").trim();

      if (!/^\d+$/.test(leagueId) || !/^\d{4}$/.test(season) || !teamAbbr) {
        return new Response(JSON.stringify({ ok: false, error: "Missing leagueId or team" }), {
          status: 400,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
      if (swid && !swid.startsWith("{")) swid = `{${swid}}`;

      const headers = {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0",
        "x-fantasy-filter": JSON.stringify({
          players: {
            filterSlotIds: { value: [16] },
            limit: 40
          }
        })
      };
      if (espnS2 || swid) {
        headers["Cookie"] = `espn_s2=${espnS2}; SWID=${swid}`;
      }

      try {
        const espnUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leagues/${leagueId}?view=kona_player_info`;
        const resp = await fetch(espnUrl, { headers });
        if (!resp.ok) {
          return new Response(JSON.stringify({ ok: false, error: `ESPN API returned HTTP ${resp.status}` }), {
            status: resp.status,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }
        const data = await resp.json();
        const match = (data.players || []).find(entry => {
          const p = entry?.player;
          if (!p) return false;
          return (NFL_TEAM_MAP[p.proTeamId] || "").toUpperCase() === teamAbbr;
        });

        if (!match || !match.player) {
          return new Response(JSON.stringify({ ok: false, error: `No D/ST found for ${teamAbbr}` }), {
            status: 404,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }

        const p = match.player;
        const statsArr = Array.isArray(p.stats) ? p.stats : [];
        const weeks = {};

        for (const s of statsArr) {
          if (s.statSourceId !== 0 || s.statSplitTypeId !== 1) continue;
          const wk = Number(s.scoringPeriodId || 0);
          if (wk < 1 || wk > 18) continue;

          const rawStats = s.stats || {};
          const appliedStats = s.appliedStats || {};
          const rows = [];

          for (const [statId, scoreVal] of Object.entries(appliedStats)) {
            if (typeof scoreVal !== "number") continue;
            const isTierBand = ["89","90","91","92","121","122","123","124","125","128","129","130","131","132","133","134","135","136"].includes(statId);
            if (scoreVal === 0 && !isTierBand) continue;
            const countRaw = typeof rawStats[statId] === "number" ? rawStats[statId] : 1;
            const ptsPer = countRaw !== 0 ? Number((scoreVal / countRaw).toFixed(2)) : 0;
            rows.push({
              statId,
              label: ESPN_DST_STAT_LABELS[statId] || `Stat #${statId}`,
              ptsPer,
              count: countRaw,
              score: Number(scoreVal.toFixed(1))
            });
          }

          rows.sort((a, b) => (a.score < 0 ? 1 : 0) - (b.score < 0 ? 1 : 0) || Number(a.statId) - Number(b.statId));

          const total = typeof s.appliedTotal === "number"
            ? Number(s.appliedTotal.toFixed(1))
            : Number(rows.reduce((sum, r) => sum + r.score, 0).toFixed(1));

          weeks[wk] = {
            week: wk,
            source: "ESPN Official",
            total,
            pointsAllowed: typeof rawStats["120"] === "number" ? rawStats["120"] : null,
            yardsAllowed: typeof rawStats["127"] === "number" ? rawStats["127"] : null,
            rows
          };
        }

        const seasonRow = statsArr.find(s => s.statSourceId === 0 && s.statSplitTypeId === 0);
        return new Response(JSON.stringify({
          ok: true,
          name: p.fullName || `${teamAbbr} D/ST`,
          team: teamAbbr,
          seasonTotal: typeof seasonRow?.appliedTotal === "number" ? Number(seasonRow.appliedTotal.toFixed(1)) : null,
          weeks
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message || "DST fetch failed" }), {
          status: 500,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
    }

        if (url.pathname === "/api/injuries") {
      const season = (url.searchParams.get("season") || "2026").trim();
      const csvUrl = `https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_${encodeURIComponent(season)}.csv`;
      try {
        const resp = await fetch(csvUrl, {
          headers: { "User-Agent": "FantasyFan-Worker/1.0" },
          cf: { cacheTtl: 21600, cacheEverything: true }
        });
        if (!resp.ok) {
          return new Response(JSON.stringify({ ok: false, season, status: resp.status, injuries: {} }), {
            status: 200,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }
        const csvText = await resp.text();
        const parseCsvLine = (line) => {
          const out = [];
          let cur = "", inQ = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
              if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
              else inQ = !inQ;
            } else if (ch === ',' && !inQ) {
              out.push(cur);
              cur = "";
            } else {
              cur += ch;
            }
          }
          out.push(cur);
          return out;
        };

        const lines = csvText.split(/\r?\n/);
        if (lines.length < 2) {
          return new Response(JSON.stringify({ ok: true, season, injuries: {} }), {
            status: 200,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }
        const headers = parseCsvLine(lines[0]).map(h => h.trim());
        const idx = (k) => headers.indexOf(k);
        const iType = idx("season_type");
        const iWeek = idx("week");
        const iName = idx("full_name");
        const iRepStatus = idx("report_status");
        const iRepInj = idx("report_primary_injury");
        const iPracInj = idx("practice_primary_injury");
        const iPracStatus = idx("practice_status");

        const norm = (s) => String(s || "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z\s]/g, "").replace(/\s+/g, " ").trim();
        const injuries = {};

        for (let r = 1; r < lines.length; r++) {
          const ln = lines[r];
          if (!ln) continue;
          const cols = parseCsvLine(ln);
          const sType = iType >= 0 ? (cols[iType] || "").trim() : "REG";
          if (sType && sType !== "REG") continue;
          const wk = iWeek >= 0 ? (cols[iWeek] || "").trim() : "";
          const name = iName >= 0 ? norm(cols[iName]) : "";
          if (!name || !wk) continue;

          const cleanCsv = (v) => {
            const s = String(v || "").trim();
            return (!s || /^(NA|NULL|N\/A)$/i.test(s)) ? "" : s;
          };
          const status = iRepStatus >= 0 ? cleanCsv(cols[iRepStatus]) : "";
          const injury = (iRepInj >= 0 ? cleanCsv(cols[iRepInj]) : "") || (iPracInj >= 0 ? cleanCsv(cols[iPracInj]) : "");
          const practice = iPracStatus >= 0 ? cleanCsv(cols[iPracStatus]) : "";
          if (!status && !injury && !practice) continue;

          if (!injuries[name]) injuries[name] = {};
          injuries[name][wk] = { status, injury, practice };
        }

        return new Response(JSON.stringify({
          ok: true,
          season,
          playerCount: Object.keys(injuries).length,
          injuries
        }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*"
          }
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message || "Injury fetch failed", injuries: {} }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
    }
    return env.ASSETS.fetch(request);
  }
};