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

      if (!leagueId) {
        return new Response(JSON.stringify({ ok: false, error: "Missing League ID" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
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
          }), { status: 401, headers: { "Content-Type": "application/json" } });
        }
        if (!espnResp.ok) {
          return new Response(JSON.stringify({
            ok: false,
            error: `ESPN API returned HTTP ${espnResp.status}`
          }), { status: espnResp.status, headers: { "Content-Type": "application/json" } });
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
          headers: { "Content-Type": "application/json" }
        });
      } catch (err) {
        return new Response(JSON.stringify({
          ok: false,
          error: err.message || "Worker fetch failed"
        }), { status: 500, headers: { "Content-Type": "application/json" } });
      }
    }

    return env.ASSETS.fetch(request);
  }
};