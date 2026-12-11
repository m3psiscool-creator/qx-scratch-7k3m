"use strict";
// Droplab squads, the invite page (#/join/CODE): sign in, connect Discord, then open Droplab with the squad.
// The squad itself lives on droplab.fncslab.com; the server rules are in fngameanalyzer/party.py.
let RETURN_TO = "";   // where to go once Discord has sent the visitor back
async function joinPage(code) {
  code = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  const box = body => { app.innerHTML = head("Join a Droplab room", "Plan your drops together. The room lasts 4 hours.") + `<div class="card" id="joinbox">${body}</div>`; };
  if (!code) return box('<p>This invite link is missing its room code. Ask your teammate for the link again.</p><a href="#/">Back to home</a>');
  box('<p class="mut">Checking the room…</p>');
  const r = await post("/api/party/ticket", { code });
  if (!/^#\/join\//i.test(location.hash)) return;
  if (r.ticket) {
    box('<p>Opening Droplab…</p>');
    const f = document.createElement("form"); f.method = "post"; f.action = r.url;
    f.innerHTML = '<input type="hidden" name="ticket">'; f.firstChild.value = r.ticket; document.body.appendChild(f);
    history.replaceState(null, "", "#/");
    return f.submit();
  }
  if (r.need === "discord") {
    box(`<h2>One more step: connect Discord</h2><p>Rooms are for real players. You get Droplab for 4 hours, until the room is deleted. Connect a Discord account that is at least 30 days old. We only read its ID, nothing else.</p><p><button id="jdiscord">Connect Discord</button></p><p class="small err" id="jmsg" role="alert"></p>`);
    $("#jdiscord").onclick = e => { sessionStorage.setItem("afterDiscord", "#/join/" + code); leaveFor(e.target, "/api/trial/discord/link", {}, $("#jmsg"), "https://discord.com/"); };
    return;
  }
  box(`<h2>Could not join</h2><p>${esc(r.error || "This room could not be opened.")}</p><a href="#/">Back to home</a>`);
}
