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

      const views = [
        "mTeam",
        "mRoster",
        "mSettings",
        "mTransactions2"
      ].map(v => `view=${v}`).join("&");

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
        for (const t of (raw.teams || [])) {
          const name = (t.name || `${t.location || ""} ${t.nickname || ""}`).trim() || `Team ${t.id}`;
          teamMap[t.id] = name;
        }

        const takenPlayers = {};
        const playerNames = {};
        for (const t of (raw.teams || [])) {
          const ownerName = teamMap[t.id] || `Team ${t.id}`;
          const entries = t?.roster?.entries || [];
          for (const entry of entries) {
            const p = entry?.playerPoolEntry?.player;
            if (p && p.fullName) {
              const lowerName = p.fullName.trim().toLowerCase();
              takenPlayers[lowerName] = ownerName;
              // Also index D/ST by nickname (e.g. "commanders d/st" -> "commanders")
              if (lowerName.endsWith(" d/st")) {
                takenPlayers[lowerName.replace(" d/st", "").trim()] = ownerName;
              }
              playerNames[p.id] = p.fullName.trim();
            }
          }
        }

        const txList = (raw.transactions || [])
          .filter(tx => tx.status === "EXECUTED")
          .sort((a, b) => (b.processDate || b.proposedDate || 0) - (a.processDate || a.proposedDate || 0))
          .slice(0, 20);

        // Collect any dropped/unrostered player IDs missing from playerNames
        const missingIds = new Set();
        for (const tx of txList) {
          for (const item of (tx.items || [])) {
            if (item.playerId && !playerNames[item.playerId]) {
              missingIds.add(item.playerId);
            }
          }
        }

        // Resolve missing dropped player & D/ST names in one ESPN API call
        if (missingIds.size > 0) {
          try {
            const lookupUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/players?view=players_wl`;
            const filterHeader = JSON.stringify({
              players: {
                filterIds: { value: Array.from(missingIds) }
              }
            });
            const lookupResp = await fetch(lookupUrl, {
              headers: {
                ...headers,
                "x-fantasy-filter": filterHeader
              }
            });
            if (lookupResp.ok) {
              const playersData = await lookupResp.json();
              for (const p of (Array.isArray(playersData) ? playersData : [])) {
                if (p && p.id && p.fullName) {
                  playerNames[p.id] = p.fullName.trim();
                }
              }
            }
          } catch (_) {
            // Non-fatal: fall back to Player #ID if lookup fails
          }
        }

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
          recent_moves: recentMoves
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