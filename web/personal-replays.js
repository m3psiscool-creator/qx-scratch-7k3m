"use strict";
const replayLabels = {
  kills: "Eliminations",
  ratio: "Damage ratio", alive: "Time alive", assists: "Assists", revives: "Revives", placement: "Placement"
};

const extraReplayLabels = {
  accuracy: "Shot accuracy", weapon_damage: "Weapon damage", other_damage: "Other player damage",
  structure_damage: "Structure damage", materials_gathered: "Materials gathered",
  materials_used: "Materials used", distance_m: "Distance traveled",
  team_kills: "Team eliminations", reboots: "Times rebooted", players: "Players in match",
  recording_seconds: "Replay length"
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
  return unspecified ? replayWallClock.format(date) : replayDate.format(date);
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
  const own = result.stats || {};
  const teammates = replayTeammates(result);
  return (teammates.length ? replayComparison(result, own, teammates) : "") +
    '<section class="card"><div class="hd"><h2>Your match</h2></div>' +
    (own.damage == null && own.taken == null ? "" : replayDamage(own)) +
    replayStatGrid(own, replayLabels, true) + '</section>' +
    (details ? '<details class="card replay-details"><summary>More match stats</summary>' + details + '</details>' : "");
}

function replayComparison(result, own, teammates) {
  const recorder = (result.team || []).find(p => p.is_recorder === true || (result.recorder && p.account === result.recorder));
  const playerStats = (player, extras, recording) => ({
    ...Object.fromEntries(Object.keys(extraReplayLabels).map(key => [key, extras?.[key]])),
    ...player,
    reboots: player.reboots ?? extras?.reboots,
    recording_seconds: recording == null ? null : recording / 1000
  });
  const players = [
    playerStats({ name: recorder?.name || "You", ...own }, result.report_stats, result.recording_ms),
    ...teammates.map(p => playerStats(p, p.report_stats, p.recording_ms))
  ];
  const rows = [
    { key: "kills", label: "Eliminations", bar: true },
    { key: "damage", label: "Damage dealt", bar: true },
    { key: "taken", label: "Damage taken", bar: true },
    { key: "ratio", label: "Damage ratio" },
    { key: "assists", label: "Assists" },
    { key: "revives", label: "Revives" },
    { key: "alive", label: "Time alive", bar: true },
    { key: "placement", label: "Placement" },
    ...Object.entries(extraReplayLabels).map(([key, label]) => ({ key, label }))
  ].filter(r => players.some(p => p[r.key] != null));
  if (!rows.length) return "";
  return '<section class="card"><div class="hd"><h2>Team comparison</h2></div>' +
    '<div class="replay-compare-scroll" tabindex="0" role="region" aria-label="Team statistics">' +
    '<table class="replay-compare"><thead><tr><th scope="col">Stat</th>' +
    players.map((p, i) => '<th scope="col"><span class="replay-player-name">' +
      esc(p.name || "Teammate " + i) + '</span>' +
      (i === 0 && p.name !== "You" ? '<span class="pill ac">You</span>' :
        p.linked_pov ? '<span class="pill">POV linked</span>' : '') + '</th>').join("") +
    '</tr></thead><tbody>' + rows.map(({key, label, bar}) => {
      const max = Math.max(1, ...players.map(p => p[key] ?? 0));
      return '<tr><th scope="row">' + label + '</th>' + players.map(p => {
        const value = p[key];
        const shown = value == null ? "&#8212;" : key === "alive" || key === "recording_seconds" ? esc(dur(value)) :
          key === "ratio" ? esc(value.toFixed(2)) : key === "accuracy" ? esc(pc(value, 1)) :
          key === "distance_m" ? esc(nf(value)) + ' m' :
          key === "placement" ? '<span class="plc">#' + esc(nf(value)) + '</span>' : esc(nf(value));
        return '<td><strong>' + shown + '</strong>' +
          (bar && value != null ? '<div class="replay-meter" aria-hidden="true"><span style="width:' +
            (100 * value / max) + '%"></span></div>' : '') + '</td>';
      }).join("") + '</tr>';
    }).join("") + '</tbody></table></div>' +
    (result.match_id && teammates.some(p => p.account && !p.linked_pov) ?
      '<details class="replay-add-pov"><summary>Add teammate replay</summary>' +
      '<form id="replay-teammate-form"><label for="replay-teammate-file">Teammate POV from this match</label>' +
      '<input id="replay-teammate-file" type="file" accept=".replay" required>' +
      '<div class="replay-actions"><button type="submit">Add replay</button>' +
      '<span id="replay-teammate-status" role="status"></span></div></form></details>' : '') + '</section>';
}

function replayDamage(stats) {
  const max = Math.max(1, stats.damage ?? 0, stats.taken ?? 0);
  return '<div class="replay-damage">' + [["Dealt", stats.damage], ["Taken", stats.taken]].map(([label, value]) =>
    '<div><span class="small">Damage ' + label.toLowerCase() + '</span><strong>' + esc(nf(value)) + '</strong>' +
    (value == null ? '' : '<div class="replay-meter" aria-hidden="true"><span style="width:' +
      (100 * value / max) + '%"></span></div>') + '</div>').join("") + '</div>';
}

function replaySummary(item) {
  const result = item.result || {};
  const match = replayTime(result.match_started);
  const recorded = replayTime(result.recorded);
  const uploaded = replayTime(item.created);
  const date = match || recorded || uploaded;
  const family = /cash.?cup/i.test(result.playlist || "") ? "CASHCUP" : "FNCS";
  return '<section class="card replay-summary" data-art="" data-fam="' + family + '"><div class="hd"><div><span class="small">' +
    (match ? "Match started" : recorded ? "Replay recorded" : "Uploaded") +
    '</span><h2>' + esc(date || "Time unavailable") + '</h2></div><span class="pill' +
    (item.status === "ready" ? ' ac' : '') + '">' + esc(replayStatus[item.status]) + '</span></div>' +
    '<div class="replay-id"><span class="small">Replay ID</span><input id="replay-id" aria-label="Replay ID without hyphens" readonly value="' +
    esc(item.id.replaceAll("-", "")) + '"><button id="copy-replay-id" class="sec" type="button">Copy replay ID</button>'+
    '<span class="small" id="copy-replay-status" role="status"></span></div>' +
    (item.file ? '<div class="replay-actions replay-download"><button id="download-replay" type="button" class="sec">Download replay</button>' +
      '<span class="small" id="replay-download-status" role="status">Available until ' +
      esc(replayTime(item.file.retain_until)) + '</span></div>' : '') + '</section>';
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
    const download = $("#download-replay");
    if (download) {
      download.onclick = async () => {
        const status = $("#replay-download-status");
        download.disabled = true;
        try {
          const chunks = [];
          const headers = { authorization: "Bearer " + SESSION.token, "x-device": DEVICE };
          for (let n = 0; n < item.file.parts; n += 4) {
            const batch = await Promise.all(Array.from({ length: Math.min(4, item.file.parts - n) }, async (_, i) => {
              const r = await fetch("/api/personal-replays/" + item.id + "/parts/" + (n + i), { headers });
              if (!r.ok) throw Error("Replay download unavailable.");
              return r.blob();
            }));
            chunks.push(...batch);
            status.textContent = "Downloading " + Math.round(100 * chunks.length / item.file.parts) + "%";
          }
          const url = URL.createObjectURL(new Blob(chunks, { type: "application/octet-stream" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = item.id + ".replay";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
          status.textContent = "Available until " + replayTime(item.file.retain_until);
        } catch {
          status.textContent = "Could not download the replay.";
        } finally {
          download.disabled = false;
        }
      };
    }
    const teammateForm = $("#replay-teammate-form");
    if (teammateForm) {
      teammateForm.onsubmit = async e => {
        e.preventDefault();
        const status = $("#replay-teammate-status");
        const button = teammateForm.querySelector("button");
        button.disabled = true;
        try {
          const uploaded = await uploadReplayFile($("#replay-teammate-file").files[0], status);
          const expires = Date.now() + 180000;
          while (location.hash === route) {
            const info = await j("/api/personal-replays/" + encodeURIComponent(uploaded.id));
            if (info.status === "ready") {
              const sameMatch = info.result.match_id === item.result.match_id;
              const onTeam = info.result.recorder && replayTeammates(item.result).some(p => p.account === info.result.recorder);
              if (!sameMatch || !onTeam) throw Error("That replay is from a different match or isn't a teammate's POV.");
              await personalReplayPage(id);
              return;
            }
            if (info.error || info.status === "failed" || info.status === "expired")
              throw Error(info.error || info.result?.error || "The teammate replay could not be read.");
            if (Date.now() >= expires) {
              status.textContent = "Replay queued. This comparison updates when you reopen it after processing.";
              return;
            }
            status.textContent = "Reading teammate replay...";
            await new Promise(resolve => setTimeout(resolve, 5000));
          }
        } catch (error) {
          status.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
    }
    if (["processing","queued"].includes(item.status)) setTimeout(() => {
      if (location.hash === route) personalReplayPage(id).catch(() => {});
    }, 20000);
    return;
  }
  app.innerHTML = head("Replay uploads", "Your personal Fortnite match reports.") +
    '<section class="card"><h2>Analyze a replay</h2><p><strong>' + data.remaining +
    ' of 3</strong> free games left this week Â· Resets Monday at 00:00 UTC.</p>' +
    '<form id="replay-form"><label for="replay-file">Fortnite replay</label>' +
    '<input id="replay-file" type="file" accept=".replay" required>' +
    '<div class="replay-actions"><button class="btn" type="submit">Upload replay</button><span id="replay-progress" role="status"></span></div></form></section>' +
    '<section class="card"><h2>Recent replays</h2>' +
    (data.items.map(r => '<a class="replay-history-row" data-art="" data-fam="FNCS" href="#/replays/' + esc(r.id) + '"><div><strong>' +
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
      const r = await uploadReplayFile(file, status);
      if (location.hash === route) location.hash = "#/replays/"+r.id;
    } catch (e) { status.textContent = e.message || "Upload interrupted. Select the same file to retry."; }
    finally { button.disabled = false; }
  };
}

async function uploadReplayFile(file, status) {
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
  return r;
}
