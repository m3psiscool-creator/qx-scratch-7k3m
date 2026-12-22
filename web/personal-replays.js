"use strict";
const replayLabels = {
  kills: "Eliminations", damage: "Damage dealt", taken: "Damage taken",
  ratio: "Damage ratio", alive: "Time alive", assists: "Assists", revives: "Revives", placement: "Placement"
};

const extraReplayLabels = {
  accuracy: "Shot accuracy", weapon_damage: "Weapon damage", other_damage: "Other player damage",
  structure_damage: "Structure damage", materials_gathered: "Materials gathered",
  materials_used: "Materials used", distance_m: "Distance traveled",
  team_kills: "Team eliminations", reboots: "Times rebooted", players: "Players in match",
  recording_seconds: "Replay length"
};

const teammateReplayLabels = {
  kills: "Eliminations", placement: "Placement", alive: "Time alive", reboots: "Times rebooted"
};

const replayStatus = {
  uploading: "Upload incomplete", queued: "Queued", processing: "Processing", ready: "Ready",
  expired: "Expired", failed: "Failed"
};

const replayDateOptions = {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  second: "2-digit"
};
const replayDate = new Intl.DateTimeFormat(undefined, { ...replayDateOptions, timeZoneName: "short" });
const replayWallClock = new Intl.DateTimeFormat(undefined, { ...replayDateOptions, timeZone: "UTC" });

function replayTime(value) {
  if (!value) return "";
  const unspecified = typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(value);
  const date = new Date(typeof value === "number" ? value * 1000 : unspecified ? value + "Z" : value);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 2017) return "";
  return unspecified ? replayWallClock.format(date) + " (time zone unknown)" : replayDate.format(date);
}

function replayStatGrid(values, labels, showMissing = false) {
  const cells = Object.entries(labels).flatMap(([key, label]) => {
    const value = values?.[key];
    if (value == null && !showMissing) return [];
    const shown = value == null ? "—"
      : key === "alive" || key === "recording_seconds" ? dur(value)
      : key === "ratio" ? value.toFixed(2)
      : key === "accuracy" ? pc(value, 1)
      : key === "distance_m" ? nf(value) + " m"
      : nf(value);
    return '<div class="kpi"><dt class="l">' + esc(label) + '</dt><dd class="v">' + esc(shown) + '</dd></div>';
  });
  return cells.length ? '<dl class="kpis replay-stats">' + cells.join("") + '</dl>' : "";
}

function replayTeammates(result) {
  return (result.team || []).filter(player =>
    player.is_recorder != null ? !player.is_recorder : !!player.account && player.account !== result.recorder
  );
}

function replayReport(item) {
  const result = item.result || {};
  if (item.status !== "ready") {
    const messages = {
      uploading: "Select the same file to resume this upload.",
      queued: "Upload complete. Waiting for a replay worker. You can leave this page.",
      processing: "Reading match data. You can leave this page.",
      expired: "Upload expired. Select the file again to retry.",
      failed: result.error || "This replay did not contain readable player statistics."
    };
    return '<section class="card"><p role="status">' + esc(messages[item.status]) + '</p></section>';
  }

  const details = replayStatGrid({
    ...result.report_stats,
    recording_seconds: result.recording_ms == null ? null : result.recording_ms / 1000
  }, extraReplayLabels);
  const names = ["You", ...replayTeammates(result).map((p, i) => p.name || "Teammate " + (i + 1))];
  return '<section class="card"><div class="hd"><h2>Player stats</h2></div>' +
    '<div class="chips replay-players" role="group" aria-label="Choose a player">' +
    names.map((n, i) => '<button type="button" class="chip' + (i === 0 ? ' on' : '') +
      '" aria-pressed="' + (i === 0) + '" data-replay-player="' + i + '">' + esc(n) + '</button>').join("") +
    '</div><div id="replay-player-stats" aria-live="polite">' + replayPlayerStats(result, 0) + '</div></section>' +
    (details ? '<details class="card replay-details"><summary>More match stats</summary>' + details + '</details>' : "");
}

function replayPlayerStats(result, index) {
  if (index === 0) {
    return replayStatGrid(result.stats, replayLabels, true) +
      '<p class="small">Time alive is measured from bus exit to elimination or victory when both times are recorded.</p>';
  }
  const teammate = replayTeammates(result)[index - 1];
  const grid = replayStatGrid(teammate, teammateReplayLabels);
  return grid ? grid + '<p class="small">The replay only includes detailed combat stats for the recording player.</p>'
    : '<p class="small">No individual stats were recorded for this teammate.</p>';
}

function replaySummary(item) {
  const result = item.result || {};
  const match = replayTime(result.match_started);
  const recorded = replayTime(result.recorded);
  const uploaded = replayTime(item.created);
  const date = match || recorded || uploaded;
  return '<section class="card replay-summary"><div class="hd"><div><span class="small">' +
    (match ? "Match started" : recorded ? "Replay recorded" : "Uploaded") +
    '</span><h2>' + esc(date || "Time unavailable") + '</h2></div><span class="pill' +
    (item.status === "ready" ? ' ac' : '') + '">' + esc(replayStatus[item.status]) + '</span></div>' +
    '<div class="replay-id"><span class="small">Replay ID</span><input id="replay-id" aria-label="Replay ID without hyphens" readonly value="' +
    esc(item.id.replaceAll("-", "")) + '"><button id="copy-replay-id" class="sec" type="button">Copy replay ID</button>'+
    '<span class="small" id="copy-replay-status" role="status"></span></div></section>';
}

async function personalReplayPage(id) {
  const route = location.hash;
  const data = await j("/api/personal-replays" + (id ? "/" + encodeURIComponent(id) : ""));
  if (location.hash !== route) return;
  if (data.error) { app.textContent = data.error; return; }
  if (id) {
    const item = data;
    if (location.hash !== route) return;
    app.innerHTML = head("Replay report", "", '<a class="btn sec" href="#/replays">All replays</a>') +
      replaySummary(item) + replayReport(item);
    const field = $("#replay-id");
    $("#copy-replay-id").onclick = async () => {
      try {
        await navigator.clipboard.writeText(field.value);
        $("#copy-replay-status").textContent = "Copied";
      } catch {
        field.select();
        $("#copy-replay-status").textContent = "ID selected. Use your device’s copy shortcut.";
      }
    };
    const players = $$("[data-replay-player]", app);
    players.forEach((button, index) => {
      button.onclick = () => {
        players.forEach((other, i) => {
          other.classList.toggle("on", i === index);
          other.setAttribute("aria-pressed", String(i === index));
        });
        $("#replay-player-stats").innerHTML = replayPlayerStats(item.result, index);
      };
    });
    if (["processing","queued"].includes(item.status)) setTimeout(() => {
      if (location.hash === route) personalReplayPage(id).catch(() => {});
    }, 20000);
    return;
  }
  app.innerHTML = head("Replay uploads", "Your personal Fortnite match reports.") +
    '<section class="card"><h2>Analyze a replay</h2><p><strong>' + data.remaining +
    ' of 3</strong> free games left this week Â· Resets Monday at 00:00 UTC.</p>' +
    '<form id="replay-form"><label for="replay-file">Fortnite replay</label>' +
    '<input id="replay-file" type="file" accept=".replay" aria-describedby="replay-file-hint" required>' +
    '<p class="small" id="replay-file-hint">.replay file up to 64 MiB. Your account keeps the private report. DuoDNA uses eight core stats and available teammate information. The original file is removed after processing.</p>' +
    '<div class="replay-actions"><button class="btn" type="submit">Upload replay</button><span id="replay-progress" role="status"></span></div></form></section>' +
    '<section class="card"><h2>Recent replays</h2>' +
    (data.items.map(r => '<a class="replay-history-row" href="#/replays/' + esc(r.id) + '"><div><strong>' +
      esc(replayTime(r.created)) + '</strong><small>Uploaded</small></div><span class="pill">' +
      esc(replayStatus[r.status]) + '</span></a>').join("") || '<p>Your first match report will appear here.</p>') + '</section>';
  const form = $("#replay-form");
  const status = $("#replay-progress");
  form.onsubmit = async event => {
    event.preventDefault();
    const file = $("#replay-file", form).files[0];
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      if (!file || file.size < 8 || file.size > 64*1024*1024) throw Error("Choose a replay up to 64 MiB.");
      const header = new DataView(await file.slice(0,4).arrayBuffer());
      if (header.getUint32(0,true) !== 0x1ca2e27f) throw Error("Choose a Fortnite .replay file.");
      status.textContent = "Checking fileâ€¦";
      const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
      const r = await j("/api/personal-replays", {method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({size:file.size,digest})});
      if (!r.id) throw Error(r.error || "Could not start upload.");
      if (r.status === "uploading") {
        const step = 1024*1024;
        for (let offset=0; offset<file.size; offset+=step) {
          const part = await j("/api/personal-replays/"+r.id+"/parts/"+(offset/step),
            {method:"PUT",body:file.slice(offset,offset+step)});
          if (part.error) throw Error(part.error);
          status.textContent = "Uploaded " + Math.round(100*Math.min(file.size,offset+step)/file.size) + "%";
          if (part.status === "queued") break;
        }
      }
      if (location.hash === route) location.hash = "#/replays/"+r.id;
    } catch (e) { status.textContent = e.message || "Upload interrupted. Select the same file to retry."; }
    finally { button.disabled = false; }
  };
}
