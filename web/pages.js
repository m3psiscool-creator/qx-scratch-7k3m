"use strict";
// Public pages (open without signing in): About, How it works, FAQ, Privacy, Terms, Contact. Also the shared footer and FAQ block.
const PUBLIC_PAGES = ["plans", "about", "how", "faq", "privacy", "terms", "contact"];
const CONTACT_EMAIL = "support@fncslab.com";   // shown on the Contact page; an IONOS forward to the owner (receive only)
const UPDATED = "27 November 2026";

const FAQ = [
  ["Is it free?", "Much of it. Leaderboards, the home page, schedule, results, players, the archive and every finished tournament are free. You also get predictions and strategy for 3 upcoming or live tournaments and 3 rotation matches, once. Drop data and Droplab need Pro: $5 a month or $50 once, plus tax where it applies. See the <a href=\"#/plans\">pricing page</a>."],
  ["Can I get a refund?", "We do not give refunds, except where the law requires one. Link, which sells the plan for us, can also refund a recent payment in some cases; a refunded payment ends Pro. Cancelling a monthly plan stops future charges and keeps access to the end of the paid month. Try the free uses first."],
  ["Where does the data come from?", "From the public tournament leaderboards that Epic Games publishes for FNCS, Cash Cups and Skin Cups, and from the match replays Epic keeps for recent tournaments. Nothing runs inside your game and no login to your Epic account is needed."],
  ["Can I get banned for using it?", "No. The site never touches the Fortnite client. It only reads public leaderboards and replay files that Epic serves to everyone."],
  ["How accurate are the cutoff predictions?", "The Accuracy page shows the numbers: every finished tournament is predicted as of its start and compared with the real cutoff. The site displays one most likely estimate because nobody can know a cutoff exactly in advance; the Accuracy page shows how estimates compare with real results."],
  ["What is the contest rate?", "For any place on the map, the share of games in which two or more different teams landed there. Players on the same team never count against each other. A high rate means you will probably fight for loot."],
  ["Which tournaments and regions?", "FNCS, Cash Cups, Skin Cups and similar events in NAE, NAW, EU, BR, ASIA, ME and OCE, for Battle Royale, Reload and the other tournament playlists Epic runs."],
  ["Is it affiliated with Epic Games?", "No. FNCS Lab is an unofficial fan project. Fortnite and related names belong to Epic Games."],
];

const faqBlock = (items = FAQ) => `<div class="faq">${items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}</div>`;

// Footer art: contour lines of an island with a glide path dropping onto it (drawn in code, follows the theme accent)
const footArt = () => {
  const cx = 600, cy = 250, rings = [];
  for (let k = 1; k <= 13; k++) {
    const r0 = k * 21, pts = [];
    for (let i = 0; i <= 72; i++) {
      const a = i / 72 * Math.PI * 2;
      const w = 1 + .16 * Math.sin(a * 3 + k * .35) + .09 * Math.sin(a * 5 - k * .5) + .05 * Math.sin(a * 9 + k);
      pts.push([cx + Math.cos(a) * r0 * 2.35 * w, cy + Math.sin(a) * r0 * .78 * w]);
    }
    rings.push(`<path d="M${pts.map(p => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L")}Z" style="opacity:${(.16 + k * .055).toFixed(2)}"/>`);
  }
  return `<svg class="pf-art" viewBox="0 0 1200 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><linearGradient id="pfg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--bg)"/><stop offset="1" stop-color="var(--bg)" stop-opacity="0"/></linearGradient></defs>
    <g fill="none" stroke="var(--ac)" stroke-width="1.4">${rings.join("")}</g>
    <path d="M150 20 Q420 -20 760 215" fill="none" stroke="var(--tx2)" stroke-width="1.4" stroke-dasharray="3 7" opacity=".7"/>
    <circle cx="150" cy="20" r="4" fill="var(--tx2)"/><circle cx="760" cy="215" r="6" fill="var(--ac)"/><circle cx="760" cy="215" r="14" fill="none" stroke="var(--ac)" opacity=".6"/>
    <rect width="1200" height="120" fill="url(#pfg)"/></svg>`;
};

const pubFoot = () => `<footer class="pubfoot"><div class="pf-top">
  <div class="pf-brand"><b>FNCS Lab</b><span>Cutoff predictions, drop spots and rotations for Fortnite tournaments.</span></div>
  <nav class="pf-cols" aria-label="Site">
    <div><h4>Product</h4><a href="/plans">Pricing</a><a href="/how">How it works</a><a href="/faq">FAQ</a></div>
    <div><h4>Company</h4><a href="/about">About</a><a href="/contact">Contact</a></div>
    <div><h4>Legal</h4><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
  </nav></div>
  <div class="pf-bar"><span>Unofficial fan site, not affiliated with Epic Games.</span><span>FNCS Lab ©${new Date().getFullYear()}. All Rights Reserved</span></div>
  ${footArt()}</footer>`;

const cta = () => sessionOk() ? "" : `<section class="pg-cta"><h2>Try it on your next cup</h2><p>Sign in with Google and start free.</p><div class="gslot" style="display:flex;justify-content:center;margin-top:18px"></div><p class="small" id="lp-msg" style="margin-top:10px;color:var(--bad)"></p></section>`;

const PAGES = {
  plans: ["Pro and pricing", "", '<div id="planbox"></div>'],   // drawn by plans.js
  about: ["About FNCS Lab", "A tool that answers the questions you have during a tournament.", `
    <section><h2>What it is</h2>
    <p>FNCS Lab is an analysis site for Fortnite competitive tournaments: FNCS, Cash Cups and Skin Cups. It tells you where the cutoff for your goal is likely to land, what a plan for the window looks like, where the teams that qualified dropped, and how they rotated.</p></section>
    <section><h2>Why it exists</h2>
    <p>During a cup you have a few hours, a handful of games and a lot of guessing: do I need a high-elim game now, can I fit another match, is the drop I always take worth it? The answers are in the results of every tournament that came before. This site collects those results and turns them into numbers you can use before you queue.</p></section>
    <section><h2>What is inside</h2><div class="pg-grid">
      <div><b>Live cutoff predictions</b><span>One most likely cutoff estimate for any rank from 1 to 10,000, updated while the tournament runs.</span></div>
      <div><b>Strategy plan</b><span>Points to aim for after each game, finisher profiles, pace and a safety margin for your goal.</span></div>
      <div><b>Dropspots</b><span>Heatmaps of where qualifying teams landed, with contest rate, points and best teams for any area you draw.</span></div>
      <div><b>Chest positions</b><span>Chests marked in Dropspots, with how often each is opened early.</span></div>
      <div><b>Rotations</b><span>Replay a game's drop and rotations and see where teams stood when each storm circle closed.</span></div>
      <div><b>Accuracy log</b><span>Every prediction is kept and scored against the real result, so you can see how far to trust it.</span></div></div></section>
    <section><h2>How it stays honest</h2>
    <p>Predictions are estimates and the site says so. Where there is not enough history for a mode, it tells you instead of guessing quietly, and the Accuracy page shows the errors, not just the wins. Numbers that are estimated rather than measured are marked.</p></section>
    <section><h2>Not affiliated with Epic Games</h2>
    <p>FNCS Lab is an unofficial fan project. It uses public tournament data and recent public match replays. Fortnite, FNCS and all related names and artwork belong to Epic Games, Inc.</p></section>`],
  how: ["How it works", "Where the numbers come from and what they mean.", `
    <section><h2>1. The data</h2>
    <p>Epic publishes the leaderboard of every tournament window. A collector reads those boards while a window is live (about once a minute) and stores the top 1,000 teams game by game, plus the points at deeper ranks down to 10,000. Finished windows become the history that predictions learn from.</p></section>
    <section><h2>2. Cutoff predictions</h2>
    <p>Before a window starts, the prediction comes from comparable finished events: same gamemode, same format (number of games and scoring), same region first, with newer events counting more. While it runs, the site simulates the field player by player, using what comparable players had at the same moment in past events. The site presents one <b>most likely estimate</b> for the cutoff. Estimates can differ from the final result, so the Accuracy page compares past predictions with what actually happened.</p></section>
    <section><h2>3. Strategy</h2>
    <p>Games left, games that fit in the time you have, and the points per game you would need are worked out from real sequences of past finishers, not an even split. Finishers' points fall with game number, so checkpoints follow what really happened.</p></section>
    <section><h2>4. Dropspots and contest rate</h2>
    <p>Epic keeps a replay of each tournament match for a few weeks. The site reads the first minutes of recent replays to find where each team landed, then matches the teams to the leaderboard to learn how they finished. The <b>contest rate</b> of an area is the share of games with a landing there in which two or more different teams landed there. Teammates never count against each other. Older data that does not record which match a landing belongs to uses an estimate, and says so.</p></section>
    <section><h2>5. Chests and rotations</h2>
    <p>Chest positions are measured from where players stood when they opened them, and the rate is how often one was opened in the first minutes. Rotations come from full replays: where a team was when each storm circle started closing, and whether it was outside when it closed.</p></section>
    <section><h2>Limits</h2>
    <p>Epic's endpoints are unofficial and can change. Only the top 1,000 teams of each window are stored in full. Replays are deleted after a few weeks, so landing data only exists for recent tournaments. Predictions are estimates, not guarantees.</p></section>`],
  faq: ["Frequently asked questions", "Short answers.", `<section>${faqBlock()}</section>`],
  contact: ["Contact", "Questions, bugs, ideas, or a request to delete your data.", `
    <section><h2>Get in touch</h2>
    ${CONTACT_EMAIL ? `<p>Email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>` : `<p>Once you are signed in, use <b>Send feedback</b> at the bottom of the left menu. It reaches the owner directly and is the quickest way to report a bug, ask for a feature, or ask for your data to be removed.</p>`}</section>
    <section><h2>Reporting a wrong number</h2><p>Tell us the tournament, the region and what looked wrong. Predictions that missed badly are always worth a look.</p></section>`],
  privacy: ["Privacy policy", "Last updated " + UPDATED + ".", `
    <section><h2>Who runs this site</h2>
    <p>FNCS Lab is operated by Flow Tweaks, based in Missouri, USA, which is responsible for the data described here.</p></section>
    <section><h2>What we collect</h2>
    <p>When you sign in with Google we receive your Google account identifier, name, email address, and profile picture URL. We store the identifier, name, email address and the times you first and last signed in. We do not receive your Google password.</p>
    <p>For free uses, trials and paid plans we also store: which tournaments and matches you unlocked; a one-way coded form of your network address and a random identifier of your browser, so the free allowance is limited to one per person; for the Droplab trial, if we ask you to connect Discord, a coded form of your Discord account ID (we read only the ID, to check the account's age and that it has not had a trial); and your plan, its dates, your agreement to the Terms and Stripe's customer and subscription numbers. We never see or store card numbers. For the referral program we store your invite code, the reward you chose, which accounts signed in through your link and paid, what you earned and when it was paid, and coded forms of your network and browser to detect self-invites. Payout details go to Stripe, not to us.</p>
    <p>If you look yourself up by Epic name, the site searches Epic's <b>public</b> tournament leaderboards for that name. We do not ask for your Epic login and cannot see anything private on your Epic account. Your saved Epic name stays in your browser.</p></section>
    <section><h2>What is kept in your browser</h2>
    <p>Your sign-in token (valid for 30 days), the random browser identifier, theme, region and similar settings are kept in your browser's local storage. The site sets no tracking or advertising cookies. Signing out removes the token. Droplab sets one sign-in cookie that expires after at most 12 hours. Stripe's payment page sets its own cookies.</p></section>
    <section><h2>Usage statistics</h2>
    <p>We use Vercel Web Analytics to count which pages are opened. It sets no cookies. We send it only the name of the section (for example "drops"), never a player name, account or tournament, and it records general details such as country, device and browser type.</p></section>
    <section><h2>How we use it</h2>
    <p>To let you sign in, give you the access you are entitled to, take payments, prevent abuse of free uses and trials, meet legal duties such as tax records, and understand how much the site is used. We do not sell your data, share it with advertisers, or use it to send marketing email.</p></section>
    <section><h2>Services we rely on</h2>
    <p>Google (sign-in), Stripe and its Link service (payments; Link is the seller of record and handles your payment details and billing address under its own privacy policy), Discord (trial verification, only if you connect it), Vercel (hosting) and Neon (database). They process data on our behalf under their own terms. Tournament data comes from Epic Games' public endpoints.</p></section>
    <section><h2>Your choices</h2>
    <p>You can sign out at any time, clear the site's local storage in your browser, or ask for your stored sign-in record to be deleted through the <a href="#/contact">Contact</a> page. You can also remove the site's access to your Google account at <b>myaccount.google.com/permissions</b>. Records needed to stop repeat free trials, and payment and tax records, may be kept after a deletion request for as long as that need or the law requires.</p></section>
    <section><h2>Changes</h2><p>If this policy changes, the date above changes with it.</p></section>`],
  terms: ["Terms of use", "Last updated " + UPDATED + ".", `
    <section><h2>1. Agreement</h2>
    <p>These Terms are a contract between you and Flow Tweaks, which operates FNCS Lab ("we"). They cover fncslab.com, droplab.fncslab.com and everything offered on them. By signing in, using the site or paying, you accept them. If you do not accept them, do not use the site.</p></section>
    <section><h2>2. Who may use it</h2>
    <p>You must be at least 13, or older if your country requires it. If you are under 18 (or under the age of majority where you live), your parent or legal guardian must agree to these Terms, and only an adult or someone with that adult's permission may pay.</p></section>
    <section><h2>3. Your account</h2>
    <p>Sign-in is with Google. One account per person. Your access is personal: do not share, sell or lend it. You are responsible for what happens under your account.</p></section>
    <section><h2>4. Free uses and trials</h2>
    <p>Finished tournaments are free. The free allowance (predictions and strategy for 3 upcoming or live tournaments, and 3 rotation matches) is given once and does not refill. It and the 24-hour Droplab trial are limited to one per person, which we apply by account, network, browser and, where we ask you to connect it for the trial, Discord account. People who share a network or device may therefore share one allowance. The trial needs no payment details, charges nothing and does not turn into a paid plan. We may change or withdraw free uses and trials for the future.</p></section>
    <section><h2>5. Paid plans</h2>
    <p><b>Pro monthly</b> costs US$5 a month and <b>renews automatically</b> every month until you cancel. Cancel on the pricing page at any time before the renewal date; access continues to the end of the paid month. <b>Pro for life</b> costs US$50 once and lasts for as long as we operate the service; it does not mean your lifetime, and it ends if the service is discontinued. Purchases are sold through <b>Link, a Stripe company, which is the seller of record</b>: it takes the payment, adds and pays any sales tax or VAT, sends receipts and answers payment questions, under its own terms. It may show the price in your own currency. If a payment fails, access may stop. We may change prices for new purchases at any time, and for a monthly plan from a later renewal after giving notice on the site or by email.</p></section>
    <section><h2>6. No refunds</h2>
    <p><b>All sales are final. Payments are not refunded or credited, in whole or in part,</b> including for unused time, a change of mind, cancellation, loss of data sources or features, or suspension for breaking these Terms. This does not take away any refund or other right that the law gives you and that cannot be waived. As seller of record, Link may itself refund a payment (for example within 60 days of it, to settle a payment problem); a refunded payment ends paid access and may block the account. By buying you ask for access to start immediately and, where the law allows, give up any withdrawal or cooling-off period.</p></section>
    <section><h2>7. Chargebacks</h2>
    <p>Contact us before disputing a charge. A disputed or reversed payment ends paid access and may block the account.</p></section>
    <section><h2>8. Referral program</h2>
    <p><b>Who counts.</b> A reward is earned only when someone who has never paid for Pro opens your invite link, signs in and pays. The first invite link they used counts. Inviting yourself, using your own other accounts, or opening your link in your own browser does not count.</p>
    <p><b>Your reward.</b> You choose one: <b>30 days of Pro</b> for each paying friend, once per friend; or, if you are <b>18 or older</b>, a <b>commission of 20% of the US dollar list price</b> of each payment that friend makes (US$1 for each monthly payment, US$10 for a lifetime purchase) for as long as they keep paying. The choice in force when a friend first pays stays for that friend. Free time has no cash value, is saved while your monthly plan renews and starts when it stops renewing, and adds nothing to Pro for life.</p>
    <p><b>Payment.</b> A commission waits 30 days. We pay balances of at least US$10 through Stripe to the email on your account; you must give Stripe the details it asks for, and we can only pay where Stripe can send money. A refunded, disputed or reversed payment cancels what it earned, and anything already paid for it is taken from later earnings.</p>
    <p><b>Fees and taxes are yours.</b> We pay none of the fees or taxes on your earnings. Any fee for sending, converting or receiving the money is taken out of your payment, so you receive less than your balance when there is one; if fees would take all or most of it, we may wait until your balance is larger. You alone must report and pay any tax on what you earn, and we withhold none for you unless the law requires it. We may ask for tax information before paying, and we report payments to tax authorities where the law requires it.</p>
    <p><b>How to share.</b> Always say clearly that you earn from your link. No spam, no breaking the rules of the place you post in, no pretending to be us or Epic Games, no ads on our name. We may withhold rewards gained by breaking these Terms, and may change or end the program for future payments; commissions already earned are still paid.</p></section>
    <section><h2>9. Rules</h2>
    <p>Do not: bypass or tamper with sign-in, payment or access limits; create extra accounts or use other means to get more free uses or trials; scrape, copy in bulk, resell or republish the site's data, maps or predictions; attack, overload or reverse engineer the service; use it to cheat, to harass anyone or to break the law or a tournament's rules. You are responsible for following the rules of the games and tournaments you play.</p></section>
    <section><h2>10. Estimates, not promises</h2>
    <p>Predictions, plans, maps, chest positions, rotations and statistics are estimates built from past and third-party data. They can be wrong, late or missing. Nothing guarantees a placement, qualification, prize or any other result. You rely on them at your own risk.</p></section>
    <section><h2>11. Not affiliated with Epic Games</h2>
    <p>FNCS Lab is unofficial and is not affiliated with, endorsed by or sponsored by Epic Games, Inc. Fortnite, FNCS and related names, maps and artwork belong to their owners. Paying for Pro buys access to our analysis tools, not any right in Epic's content. Data sources we depend on may change or stop at any time.</p></section>
    <section><h2>12. Our content</h2>
    <p>The site's software, design and analysis belong to us or our licensors. You get a personal, limited, non-transferable, revocable right to use them for your own play.</p></section>
    <section><h2>13. Changes, interruptions and ending</h2>
    <p>We may change, limit, interrupt or discontinue any part of the service, including paid features, at any time. We may suspend or end your access if you break these Terms, create legal or security risk, or if we stop the service. You may stop using it at any time. Sections that by their nature should survive ending do so.</p></section>
    <section><h2>14. Disclaimer of warranties</h2>
    <p>To the fullest extent the law allows, the service is provided <b>"as is" and "as available", without warranties of any kind</b>, express or implied, including merchantability, fitness for a particular purpose, accuracy, availability and non-infringement.</p></section>
    <section><h2>15. Limit of liability</h2>
    <p>To the fullest extent the law allows, we are not liable for indirect, incidental, special, consequential or punitive losses, or for lost profits, prizes, winnings, ranking, data or goodwill. Our total liability for all claims is limited to the greater of what you paid us in the 12 months before the claim and US$50. Nothing here limits liability that cannot be limited by law.</p></section>
    <section><h2>16. Indemnity</h2>
    <p>To the extent the law allows, you will cover claims, losses and reasonable costs that arise from your misuse of the service or your breach of these Terms or of the law.</p></section>
    <section><h2>17. Law and disputes</h2>
    <p>Contact us first and give us 30 days to resolve a dispute. These Terms are governed by the laws of the State of Missouri, USA, without regard to conflict-of-law rules, and disputes go to the state or federal courts located in Missouri, except where consumer law gives you the right to your own law or courts. Claims must be brought individually, as far as the law allows.</p></section>
    <section><h2>18. General</h2>
    <p>If part of these Terms cannot be enforced, the rest still applies. Not enforcing a term is not giving it up. You may not transfer this contract; we may transfer it with the service. These Terms and the <a href="#/privacy">privacy policy</a> are the whole agreement. We may update them; the date above shows the latest version, and continuing to use the site means you accept it. Changes do not remove rights you already paid for retroactively.</p></section>
    <section><h2>19. Contact</h2><p>See the <a href="#/contact">Contact</a> page.</p></section>`],
};

function publicPage(p) {
  destroyCharts();
  const [title, sub, body] = PAGES[p] || PAGES.about;
  document.title = title + " · FNCS Lab";
  app.innerHTML = `<div class="pg${p === "plans" ? " wide" : ""}"><a class="pg-back" href="#/">← ${sessionOk() ? "Home" : "FNCS Lab"}</a>${p === "plans" ? "" : `<h1>${title}</h1><p class="pg-sub">${sub}</p>`}${body}${cta()}${pubFoot()}</div>`;
  googleSlots();
}

// the nav shown above the signed-out pages: scrolls to a part of the home page or opens a public page
document.addEventListener("click", e => {
  const a = e.target.closest("[data-scroll]"); if (!a) return;
  e.preventDefault();
  const go = () => { const t = document.getElementById(a.dataset.scroll); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); else window.scrollTo({ top: 0, behavior: "smooth" }); };
  if (currentPage()) { location.hash = "#/"; setTimeout(go, 80); } else go();
});
