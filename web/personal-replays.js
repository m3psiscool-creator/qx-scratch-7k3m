"use strict";
const replayLabels = {
  kills: "Eliminations", damage: "Damage dealt", taken: "Damage taken",
  ratio: "Damage ratio", alive: "Time alive", assists: "Assists", revives: "Revives", placement: "Placement"
};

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
  return '<dl class="replay-stats">' + item.selected.map(key => {
    const value = result.stats[key];
    let shown = "Unavailable";
    if (value != null) shown = key === "alive" ? dur(value) : key === "ratio" ? value.toFixed(2) : nf(value);
    return '<div><dt>' + esc(replayLabels[key]) + '</dt><dd>' + shown + '</dd></div>';
  }).join("") + '</dl><p class="small">Time alive runs from observed bus exit to elimination or victory when the replay provides both times. Damage ratio is unavailable with zero damage taken.</p>';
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
    '<form id="replay-form"><label>Fortnite replay<br><input type="file" accept=".replay" required></label>' +
    '<p class="small">Up to 64 MiB. Match statistics and available team records stay in your account for DuoDNA. The original file is removed after processing.</p>' +
    '<fieldset class="replay-options"><legend>Stats to show</legend>' +
    Object.entries(replayLabels).map(([k,label],i) => '<label><input type="checkbox" value="' + k + '"' + (i<5?" checked":"") + '> ' + label + '</label>').join("") +
    '</fieldset><button class="btn" type="submit">Upload replay</button> <span id="replay-progress" role="status"></span></form></section>' +
    '<section class="card"><h2>Recent replays</h2>' +
    (data.items.map(r => '<p><a href="#/replays/' + esc(r.id) + '">' + esc(fmt(r.created)) +
      '</a> · ' + esc(r.status) + '<br><small>' + esc(r.id) + '</small></p>').join("") || '<p>Your first match report will appear here.</p>') + '</section>';
  const form = $("#replay-form");
  const status = $("#replay-progress");
  form.onsubmit = async event => {
    event.preventDefault();
    const file = form.querySelector('[type=file]').files[0];
    const selected = Array.from(form.querySelectorAll(':checked'), c => c.value);
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      if (!selected.length) throw Error("Choose at least one stat.");
      if (!file || file.size < 8 || file.size > 64*1024*1024) throw Error("Choose a replay up to 64 MiB.");
      const header = new DataView(await file.slice(0,4).arrayBuffer());
      if (header.getUint32(0,true) !== 0x1ca2e27f) throw Error("Choose a Fortnite .replay file.");
      status.textContent = "Checking file…";
      const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,"0")).join("");
      const r = await j("/api/personal-replays", {method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({size:file.size,digest,selected})});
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
