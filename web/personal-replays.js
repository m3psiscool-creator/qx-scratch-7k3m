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

function replayStatGrid(values, labels, showMissing = false) {
  const cells = Object.entries(labels).flatMap(([key, label]) => {
    const value = values?.[key];
    if (value == null && !showMissing) return [];
    const shown = value == null ? "Unavailable"
      : key === "alive" || key === "recording_seconds" ? dur(value)
      : key === "ratio" ? value.toFixed(2)
      : key === "accuracy" ? pc(value, 1)
      : key === "distance_m" ? nf(value) + " m"
      : nf(value);
    return '<div><dt>' + esc(label) + '</dt><dd>' + esc(shown) + '</dd></div>';
  });
  return cells.length ? '<dl class="replay-stats">' + cells.join("") + '</dl>' : "";
}

function replayReport(item) {
  const result = item.result || {};
  if (item.status !== "ready") {
    const messages = {
      uploading: "Select the same file to resume this upload.",
      queued: "Queued for analysis. The worker checks about every 10 minutes. You can leave this page.",
      processing: "Reading match data. You can leave this page.",
      expired: "Upload expired. Select the file again to retry.",
      failed: result.error || "This replay did not contain readable player statistics."
    };
    return '<p role="status">' + esc(messages[item.status]) + '</p>';
  }
  const details = replayStatGrid({
    ...result.report_stats,
    recording_seconds: result.recording_ms == null ? null : result.recording_ms / 1000
  }, extraReplayLabels);
  return replayStatGrid(result.stats, replayLabels, true) +
    '<p class="small">Time alive runs from observed bus exit to elimination or victory when the replay provides both times. Damage ratio is unavailable with zero damage taken.</p>' +
    (details ? '<h2>Match details</h2>' + details : "");
}

async function personalReplayPage(id) {
  const route = location.hash;
  const data = await j("/api/personal-replays" + (id ? "/" + encodeURIComponent(id) : ""));
  if (location.hash !== route) return;
  if (data.error) { app.textContent = data.error; return; }
  if (id) {
    const item = data;
    if (location.hash !== route) return;
    app.innerHTML = head("Replay report", "") + '<a href="#/replays">All replays</a><section class="card">' +
      (item.error ? esc(item.error) : '<p class="small">Replay ID &nbsp; <code>' + esc(item.id) + '</code></p>' + replayReport(item)) + '</section>';
    if (["processing","queued"].includes(item.status)) setTimeout(() => {
      if (location.hash === route) personalReplayPage(id).catch(() => {});
    }, 20000);
    return;
  }
  app.innerHTML = head("Replay uploads", "Your personal Fortnite match reports.") +
    '<section class="card"><h2>Analyze a replay</h2><p><strong>' + data.remaining +
    ' of 3</strong> free games left this week · Resets Monday at 00:00 UTC.</p>' +
    '<form id="replay-form"><label for="replay-file">Fortnite replay</label>' +
    '<input id="replay-file" type="file" accept=".replay" aria-describedby="replay-file-hint" required>' +
    '<p class="small" id="replay-file-hint">.replay file up to 64 MiB. Your account keeps the private report. DuoDNA uses eight core stats and available teammate information. The original file is removed after processing.</p>' +
    '<div class="replay-actions"><button class="btn" type="submit">Upload replay</button><span id="replay-progress" role="status"></span></div></form></section>' +
    '<section class="card"><h2>Recent replays</h2>' +
    (data.items.map(r => '<p><a href="#/replays/' + esc(r.id) + '">' + esc(fmt(r.created)) +
      '</a> · ' + esc(r.status) + '<br><small>' + esc(r.id) + '</small></p>').join("") || '<p>Your first match report will appear here.</p>') + '</section>';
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
      status.textContent = "Checking file…";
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
