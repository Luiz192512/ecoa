// The whiteboard flow editor on our graph model (src/graph.ts): a pan/zoom canvas of node
// cards joined by curved edges. Drag a card to move it, drag from a port (Next Step, a button, a quick reply, Yes /
// Otherwise, a randomizer variant) onto a card to connect it, or onto empty canvas to add the next step there; tap
// a card to edit it in the side panel (a bottom sheet on a phone). Mouse, trackpad (two-finger scroll pans, pinch
// zooms) and touch (one finger pans, two pinch) all go through pointer events. Autosaves a draft; Publish makes it
// live. A published automation opens in the published view first: read-only, a "You are viewing a published
// version" bar with Edit, the Key metrics panel down the left (each tile opens the people behind it), and an Edit
// Automation button; editing starts from there (#edit in the URL keeps it across a reload) and Publish returns to it.
// A never-published draft opens straight in the editor. Zoom + / - sit mid-right and ? (how to pan and zoom) bottom
// right. Plain JS with no build step, served by the Worker at /admin/flows/editor.js; no template literals inside,
// so it can live in a String.raw.

export const EDITOR_CSS = `
.fe [hidden]{display:none!important}
.wrap:has(.fe){max-width:none;padding:0}.wrap:has(.fe) .ttl{display:none}
html:has(.fe),body:has(.fe){height:100%;overflow:hidden}
.fe{position:relative;height:100vh;height:100dvh;display:flex;flex-direction:column;--ban:#fff2e0;--banl:#fddb9b}
:root[data-theme=dark] .fe{--ban:#2b2416;--banl:#4d3f1f}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .fe{--ban:#2b2416;--banl:#4d3f1f}}
.fe-top{display:flex;align-items:center;gap:8px;padding:0 16px 0 24px;border-bottom:1px solid var(--line);background:var(--canvas);z-index:5;height:60px;flex:none}
.fe-top a.bk{color:var(--mut);white-space:nowrap;opacity:1}.fe-top a.bk:hover{color:var(--ink)}
.fe-top .sep{display:grid;color:var(--pri)}
.fe-top .nm{flex:0 1 auto;min-width:60px;max-width:40vw;width:auto;margin:0;border:1px solid transparent;background:none;font-weight:500;font-size:14px;padding:6px 4px;text-overflow:ellipsis}
.fe-top .pen{display:grid;color:var(--mut);margin:0 6px 0 -4px;cursor:text}
.fe-edit{display:inline-flex;align-items:center;gap:8px;height:44px;margin:0;padding:0 12px;background:var(--panel);color:var(--ink);border:1px solid var(--edge);border-radius:8px;font-weight:600;white-space:nowrap}
.fe-edit:hover{background:var(--hover)}
.fe-mid{position:relative;flex:1;display:flex;min-height:0;overflow:hidden}
/* Key metrics: a 380px white panel over the canvas's left edge, a round handle to slide it away */
.fe-km{position:absolute;left:0;top:0;bottom:0;width:380px;max-width:86vw;padding:24px;overflow-y:auto;background:var(--panel);border-right:1px solid var(--line);box-shadow:12px 0 24px -5px rgba(132,146,166,.16);z-index:4;transition:transform .3s var(--ease),visibility 0s}
.fe-km.shut{transform:translateX(-100%);visibility:hidden;transition:transform .3s var(--ease),visibility 0s .3s}
.fe-km h2{font-size:20px;line-height:32px;font-weight:700;margin:0}
.fe-km .trg{color:var(--mut);font-size:13px;line-height:18px;margin:4px 0 20px}
.fe-km select.kmv{display:block;max-width:100%;margin:8px 0 20px;padding:6px 10px;font:inherit;font-size:14px;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:6px}
.fe-km .tiles{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.fe-km .tile{position:relative;display:block;width:100%;min-height:96px;margin:0;padding:12px;text-align:left;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:6px;font-weight:400}
.fe-km .tile:hover{background:var(--hover)}
.fe-km .lb{display:block;color:var(--mut);font-size:14px;line-height:20px}
.fe-km .v{display:block;font-size:24px;line-height:36px;font-weight:700;margin-top:10px;font-variant-numeric:tabular-nums;padding-right:20px}
.fe-km .v small{font-size:14px;font-weight:400;margin-left:6px}
.fe-km .go{position:absolute;right:10px;bottom:20px;display:grid}
.fe-km .hint{color:var(--mut);font-size:12px;line-height:17px;margin:16px 0 0}
.fe-kmh{position:absolute;left:388px;top:50%;width:44px;height:44px;margin:-22px 0 0;padding:0;border:0;border-radius:50%;background:color-mix(in srgb,var(--mut) 32%,transparent);color:#fff;display:grid;place-items:center;z-index:4;transition:left .3s var(--ease)}
.fe-kmh:hover{background:color-mix(in srgb,var(--mut) 55%,transparent)}
.fe-kmh.shut{left:8px}.fe-kmh.shut svg{transform:scaleX(-1)}
.fe-ban{position:absolute;top:0;left:calc(50% + 190px);transform:translateX(-50%);display:flex;background:var(--ban);border:1px solid var(--banl);border-top:0;border-radius:0 0 6px 6px;font-size:14px;line-height:30px;color:var(--mut);white-space:nowrap;z-index:2;transition:left .3s var(--ease)}
.fe-ban.wide{left:50%}
.fe-ban span{padding:0 16px}
.fe-ban button{margin:0;padding:0 16px 0 0;background:none;color:var(--pri);font-weight:400;line-height:30px;text-decoration:underline;border-radius:0}
.fe-ban button:hover{background:none;color:var(--ink)}
/* Dialogs: the contacts behind a metric, and how to pan and zoom */
dialog.fe-dlg{border:0;border-radius:8px;padding:0;margin-top:32px;width:min(540px,calc(100% - 32px));max-height:calc(100% - 64px);background:var(--panel);color:var(--ink);box-shadow:0 20px 60px rgba(0,0,0,.3)}
dialog.fe-dlg[open]{display:flex;flex-direction:column}
dialog.fe-dlg::backdrop{background:rgba(0,0,0,.45)}
.fe-dlg .hd{display:flex;align-items:center;gap:16px;padding:20px 16px 12px 24px}
.fe-dlg h3{font-size:20px;line-height:28px;font-weight:700;margin:0}
.fe-dlg .hd form{flex:1;margin:0}.fe-dlg .hd input{margin:0;padding:7px 10px;font-size:14px;background:var(--panel)}
.fe-dlg .x{display:grid;place-items:center;min-width:44px;min-height:44px;margin:0 0 0 auto;padding:6px;background:none;color:var(--ink);border-radius:6px}.fe-dlg .x:hover{background:var(--hover)}
.fe-dlg .dtabs{display:flex;gap:20px;margin:0 24px;border-bottom:1px solid var(--line)}
.fe-dlg .dtabs button{margin:0 0 -1px;padding:6px 0 8px;background:none;color:var(--mut);font-weight:400;border-radius:0;border-bottom:2px solid transparent}
.fe-dlg .dtabs button[aria-selected=true]{color:var(--ink);border-color:var(--pri)}
.fe-dlg .hrow{display:flex;gap:20px;align-items:center;margin:0 24px;padding:16px 0;border-top:1px solid var(--line)}
.fe-dlg .hrow:first-child{border-top:0}
.fe-dlg .hrow svg{color:var(--mut)}.fe-dlg .hrow b{display:block;font-weight:600}.fe-dlg .hrow small{display:block;color:var(--mut);font-size:13px;line-height:18px;margin-top:2px}
.fe-dlg .bd{overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--line)}
.fe-dlg .dtabs+.bd{border-top:0}
.fe-dlg .crow{display:flex;align-items:center;gap:12px;padding:8px 24px;color:var(--ink);opacity:1}
.fe-dlg .crow:hover{background:var(--hover);opacity:1}
.fe-dlg .crow .av{width:36px;height:36px;font-size:14px}
.fe-dlg .crow div{flex:1;min-width:0}.fe-dlg .crow b,.fe-dlg .crow small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fe-dlg .crow b{font-weight:600}.fe-dlg .crow small,.fe-dlg .crow time{color:var(--mut);font-size:12px}
.fe-dlg .msg{padding:24px;text-align:center;color:var(--mut)}
.fe-dlg .ft{padding:12px 24px 16px;border-top:1px solid var(--line);color:var(--mut);font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.fe-dlg .ft button{margin:0}
.fe-top .nm:hover,.fe-top .nm:focus{border-color:var(--line);background:var(--field)}
.fe-top .sp{flex:1}
.fe-top button{margin:0;min-height:44px;white-space:nowrap}.fe-top>button:not(.ghost,.fe-edit),.fe-add{color:var(--onpri)}
.fe-top .saved{color:var(--mut);font-size:12px;white-space:nowrap}
.fe-test{position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:rgba(0,0,0,.55);padding:16px}
.fe-test .card{position:relative;width:min(380px,100%);background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:22px 22px 16px;text-align:center}
.fe-test h3{margin:0 0 8px;font-size:17px}
.fe-test p{margin:0 0 14px;color:var(--mut);font-size:14px;line-height:19px}
.fe-test .row{display:flex;align-items:center;gap:8px;background:var(--soft);border-radius:12px;padding:8px 8px 8px 52px;margin-bottom:12px}
.fe-test .code{flex:1;font-size:34px;line-height:44px;font-weight:700;letter-spacing:6px;font-variant-numeric:tabular-nums}
.fe-test .rf{width:44px;height:44px;font-size:20px;padding:0}
.fe-test .nt{font-size:12px;line-height:16px;margin-bottom:8px}
.fe-test .x{position:absolute;top:8px;right:10px;background:none;border:0;font-size:22px;color:var(--mut);padding:4px 8px;margin:0;cursor:pointer}
.fe-st{font-size:11px;font-weight:700;padding:0 8px;line-height:18px;border:1px solid currentColor;border-radius:999px;white-space:nowrap}
.fe-st.live{color:var(--up)}.fe-st.draft,.fe-st.off{color:var(--mut)}
.fe-menu{position:relative}.fe-menu>div{position:absolute;right:0;top:40px;background:var(--elev);border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.15);padding:6px;min-width:190px;z-index:6}
.fe-menu>div button{display:block;width:100%;text-align:left;background:none;color:var(--ink);font-weight:500;padding:9px 12px;margin:0}
.fe-menu>div button:hover{background:var(--hover)}.fe-menu>div button.dz{color:var(--red)}
.fe-probs{background:color-mix(in srgb,var(--red) 10%,var(--bg));color:var(--ink);border-bottom:1px solid var(--line);padding:10px 16px;font-size:13px;z-index:3}
.fe-probs b{color:var(--red)}.fe-probs ul{margin:4px 0 0;padding-left:18px}
.fe-vp{position:relative;flex:1;overflow:hidden;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;
  background-color:var(--hover)}
/* A plain canvas in both themes: no dot grid. */
.fe-vp.panning{cursor:grabbing}
.fe-w{position:absolute;left:0;top:0;transform-origin:0 0}
.fe-w svg{position:absolute;overflow:visible;pointer-events:none}
.fe-w path.e{fill:none;stroke:var(--mut);stroke-width:1.6}.fe-w path.e.on{stroke:var(--pri);stroke-width:2.2}
.fe-w path.hit{fill:none;stroke:transparent;stroke-width:16;pointer-events:stroke;cursor:pointer}
.fe-w path.tmp{fill:none;stroke:var(--pri);stroke-width:2;stroke-dasharray:6 5}
.nd{position:absolute;width:300px;background:var(--elev);border:1px solid var(--line);border-radius:18px;box-shadow:0 2px 10px rgba(0,0,0,.06);cursor:pointer;font-size:13px;line-height:18px}
.nd.sel{box-shadow:0 0 0 2px var(--pri),0 4px 16px rgba(0,0,0,.12)}
.nd .in{position:absolute;left:-7px;top:21px;width:12px;height:12px;border-radius:50%;background:var(--elev);border:2px solid var(--mut)}
.nd.trigger .in{display:none}
.nd .hd{display:flex;align-items:center;gap:8px;padding:12px 14px;border-radius:17px 17px 0 0;font-weight:600;font-size:14px}
.nd .hd small{display:block;font-weight:400;font-size:11px;color:var(--mut);line-height:12px}
.nd .hd .ic{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;flex:none}
.nd.message .hd .ic{background:linear-gradient(45deg,#fdb641,#f5543b,#d62a8a,#7b3fe4);color:#fff}
.nd.delay .hd{background:color-mix(in srgb,#ff5a5a 16%,var(--elev))}.nd.condition .hd{background:color-mix(in srgb,#3797f0 16%,var(--elev))}
.nd.action .hd{background:color-mix(in srgb,#f5c542 30%,var(--elev))}.nd.randomizer .hd{background:color-mix(in srgb,#8c5ae8 18%,var(--elev))}
.nd .bd{padding:4px 14px 6px}
.nd .stats{display:flex;justify-content:space-between;text-align:center;margin:2px 0 10px}
.nd .stats div{flex:1;font-size:15px;font-weight:600;color:var(--pri);font-variant-numeric:tabular-nums}.nd .stats small{display:block;font-size:10px;font-weight:400;color:var(--mut)}
.nd .trg{background:color-mix(in srgb,var(--green) 16%,var(--elev));border-radius:12px;padding:10px 12px;margin:2px 0 8px}
.nd .trg .chip{padding:0 7px;line-height:18px;margin:2px 3px 0 0;background:var(--elev);border:1px solid var(--line)}
.nd .trg.cur{box-shadow:inset 0 0 0 2px var(--pri)}.nd .trg small.auto{display:block;color:var(--mut);font-size:11px;margin-top:2px}
.nd .add-trig{color:var(--pri);font-weight:600;padding:2px 2px 8px;cursor:pointer}
.nd .bb{background:var(--soft);border-radius:14px;padding:9px 12px;margin:0 0 8px}
.nd .tx{white-space:pre-wrap;word-break:break-word;max-height:126px;overflow:hidden}.nd .tx .lk{color:var(--pri)}
.nd .ph{color:var(--mut)}
.nd .bt{position:relative;display:flex;align-items:center;justify-content:center;gap:6px;background:var(--elev);border-radius:10px;margin:7px 0 0;padding:7px 10px;font-weight:600}
.nd .bt small,.nd .qr small{color:var(--pri);font-weight:500}
.nd .qr{position:relative;display:flex;align-items:center;justify-content:space-between;gap:6px;border:1px solid var(--pri);color:var(--pri);border-radius:999px;margin:0 0 6px;padding:4px 12px;font-weight:600;font-size:12px}
.nd .qr small{color:var(--mut)}
.nd .ln{padding:4px 0;border-bottom:1px solid var(--line)}.nd .ln:last-child{border:0}.nd .ln small{color:var(--mut)}
.nd .ft{position:relative;display:flex;justify-content:flex-end;align-items:center;gap:6px;color:var(--mut);font-size:12px;padding:6px 14px 12px}
.nd .br{position:relative;display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-top:1px solid var(--line);font-weight:600}
.nd .br small{color:var(--mut);font-weight:400}
.pt{position:absolute;right:-21px;top:50%;margin-top:-7px;width:14px;height:14px;border-radius:50%;background:var(--elev);border:2px solid var(--mut);cursor:crosshair;z-index:1}
.pt:after{content:"";position:absolute;inset:-9px}
.pt.on{background:var(--mut)}.pt:hover{border-color:var(--pri);background:var(--pri)}
.bt .pt{right:-31px}.qr .pt{right:-27px}.ft .pt{position:relative;right:-9px;top:auto;margin:0}.br .pt{right:-21px}
.edel{position:absolute;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;border:0;padding:0;background:var(--pri);color:#fff;font-size:15px;line-height:24px;text-align:center;cursor:pointer;z-index:2}
/* Canvas controls: 36px squares, + and - stacked mid-right, ? in the bottom right corner */
.fe-zoom{position:absolute;right:38px;top:50%;margin-top:-44px;display:flex;flex-direction:column;gap:16px;z-index:2}
.fe-zoom button,.fe-help{margin:0;width:44px;height:44px;padding:0;border-radius:8px;background:var(--panel);color:var(--ink);border:1px solid var(--edge);display:grid;place-items:center}
.fe-help{position:absolute;right:35px;bottom:35px;z-index:2}
.fe-zoom button:hover,.fe-help:hover{background:var(--hover)}
.fe-add{margin:0;padding:0;border-radius:50%;display:grid;place-items:center;box-shadow:0 2px 8px rgba(0,0,0,.08)}
.fe-add{position:absolute;right:16px;top:16px;width:48px;height:48px;background:var(--pri);border:0;font-size:26px;z-index:2}
.fe-add:hover{background:color-mix(in srgb,var(--pri) 88%,#000)}
.fe-pick{position:absolute;z-index:7;background:var(--elev);border:1px solid var(--line);border-radius:14px;box-shadow:0 10px 34px rgba(0,0,0,.18);padding:6px;width:260px}
.fe-pick button{display:flex;gap:10px;align-items:center;width:100%;margin:0;padding:8px 10px;background:none;color:var(--ink);text-align:left;font-weight:600;border-radius:10px}
.fe-pick button:hover{background:var(--hover)}.fe-pick small{display:block;color:var(--mut);font-weight:400;font-size:12px}
.fe-pick .ic,.fe-pn .ic{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;background:var(--soft)}
.fe-pn{position:absolute;right:0;top:0;bottom:0;width:390px;max-width:100%;background:var(--bg);border-left:1px solid var(--line);z-index:5;display:flex;flex-direction:column;box-shadow:-8px 0 30px rgba(0,0,0,.08)}
.fe-pn .ph{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line);font-weight:600;font-size:15px}
.fe-pn .ph .x{margin:0 0 0 auto;min-width:44px;min-height:44px;background:none;color:var(--mut);font-size:20px;padding:4px 8px}
.fe-pn .pb{flex:1;overflow:auto;padding:16px;overscroll-behavior:contain}
.fe-pn .grp{border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:12px}
.fe-pn .rw{display:flex;gap:6px;align-items:flex-start}.fe-pn .rw>*{flex:1;min-width:0}.fe-pn .rw>.x{flex:none}
.fe-pn .x{margin:0;padding:9px 10px;background:none;color:var(--mut);font-size:16px;line-height:18px}
.fe-pn .x:hover{color:var(--red);background:none}
.fe-pn .lnk{margin:0 0 10px;padding:6px 12px;background:var(--btn2);color:var(--ink);font-size:13px}
.fe-pn .hint{color:var(--mut);font-size:12px;line-height:16px;margin:-4px 0 10px}
.fe-pn .story-prev{display:block;width:90px;aspect-ratio:9/16;object-fit:cover;border-radius:8px;margin:0 0 10px}
.fe-pn .cnt{float:right;font-weight:400}.fe-pn .cnt.bad{color:var(--red)}
.fe-pn .foot{display:flex;gap:8px;padding:12px 16px;border-top:1px solid var(--line)}.fe-pn .foot button{margin:0}
.fe-pn .foot .dz{background:none;color:var(--red);margin-left:auto}
.fe-pn label{margin-top:2px}
@media (max-width:767px){
  .fe{height:calc(100dvh - 52px)}
  .fe-top{padding:8px 10px;gap:6px;flex-wrap:wrap;height:auto;min-height:60px}.fe-top button{padding:0 12px}.fe-menu{margin-left:auto}.fe-top a.bk,.fe-top .sep,.fe-top .saved,.fe-top .pen{display:none}.fe-top .nm{flex:1 1 200px;max-width:none}
  .fe-ban,.fe-ban.wide{left:50%}.fe-kmh{left:calc(86vw + 4px)}
  .fe-zoom{right:12px}.fe-help{right:12px;bottom:20px}
  .fe-pn{top:auto;left:0;width:auto;height:62%;border-left:0;border-top:1px solid var(--line);border-radius:18px 18px 0 0;box-shadow:0 -10px 30px rgba(0,0,0,.15)}
  .fe-add{top:auto;bottom:20px;right:62px}
}`;

export const EDITOR_JS = String.raw`(function () {
"use strict";
var B = JSON.parse(document.getElementById("fe-data").textContent);
var root = document.getElementById("fe");
// CAN = may edit at all (the reviewer login can't). A published automation opens in the published view (read-only,
// showing what's live even when a draft is waiting); "Edit Automation" switches to the editor on the draft.
var CAN = !B.ro;
var viewing = B.status !== "draft" || !CAN;
if (CAN && location.hash === "#edit") viewing = false;
var RO = viewing;
var G = viewing && B.published ? B.published : B.graph;
var kmShut = window.innerWidth < 768;
try { if (localStorage.getItem("km") === "shut") kmShut = true; } catch (e) {}
var view = { x: 60, y: 60, z: 1 };
var sel = null, selEdge = null, picker = null;
var curTrig = "main";
var kmVia = ""; // Key metrics' trigger picker: "" = all triggers // which of the When... card's triggers the side panel edits: "main" or an extra's id
var status = B.status, dirty = !!B.hasDraft, problems = [];
var undoStack = [], redoStack = [], lastSnap = JSON.stringify(G), snapT = null, saveT = null, saving = false, saveState = dirty ? "unpublished" : "saved";

var ICONS = {
  ig: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/></svg>',
  clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  split: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v6a6 6 0 0 0 6 6h6M18 15l-3-3M18 15l-3 3M6 9v12"/></svg>',
  bolt: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  shuffle: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
  link: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
  pen: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 7.5 3 3"/></svg>',
  chev: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  chevl: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  plusbig: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  help: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2.2-2.5 3.7"/><path d="M12 17h.01"/></svg>',
  close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  drag: '<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="8" width="12" height="20" rx="6"/><path d="M20 8v7M14 15h12"/><path d="M4 18h6M4 18l2.5-2.5M4 18l2.5 2.5M36 18h-6M36 18l-2.5-2.5M36 18l-2.5 2.5"/></svg>',
  wheel: '<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="16" y="8" width="12" height="20" rx="6"/><path d="M22 12v5"/><path d="M8 10v16M8 10l-2.5 2.5M8 10l2.5 2.5M8 26l-2.5-2.5M8 26l2.5-2.5"/></svg>',
  pad: '<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="9" width="28" height="20" rx="3"/><circle cx="16" cy="19" r="2"/><circle cx="24" cy="19" r="2"/></svg>',
  pinch: '<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="9" width="28" height="20" rx="3"/><path d="M13 24l5-5M13 24v-3.5M13 24h3.5M27 14l-5 5M27 14v3.5M27 14h-3.5"/></svg>'
};
var KINDS = {
  message: { t: "Enviar mensagem", d: "Texto, botões e respostas rápidas", ic: "ig" },
  delay: { t: "Espera", d: "Aguarda e depois continua", ic: "clock" },
  condition: { t: "Condição", d: "Divide por etiqueta, etapa, palavra-chave, seguidor", ic: "split" },
  action: { t: "Ações", d: "Etiqueta, etapa, pausa, passar para a IA", ic: "bolt" },
  randomizer: { t: "Sorteio", d: "Divisão A/B", ic: "shuffle" }
};
var SRC = {
  comment: "A pessoa comenta no seu post ou reel",
  dm: "A pessoa envia uma DM para você",
  story: "A pessoa responde ao seu story",
  mention: "A pessoa menciona você no story dela",
  welcome: "Conversa nova (primeira mensagem da pessoa)",
  none: "Só por um botão, iniciador de conversa ou outra automação"
};
var FIELDS = { tag: "Etiqueta", stage: "Etapa", keyword: "A última mensagem contém", follows: "Segue você", paused: "A IA está pausada para a pessoa" };
var ACTS = { add_tag: "Adicionar etiqueta", remove_tag: "Remover etiqueta", set_stage: "Definir etapa", pause_ai: "Pausar a IA", resume_ai: "Retomar a IA", handoff: "Passar para a IA (encerra o fluxo)", start_automation: "Iniciar outra automação" };

// ---------- tiny DOM helper ----------
function h(tag, a, kids) {
  var e = document.createElement(tag);
  if (a) for (var k in a) {
    var v = a[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "icon") e.innerHTML = ICONS[v] || "";
    else if (k === "value") e.value = v;
    else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  add(e, kids);
  return e;
}
function add(e, kids) {
  if (kids == null || kids === false) return;
  if (Array.isArray(kids)) kids.forEach(function (k) { add(e, k); });
  else e.appendChild(typeof kids === "object" ? kids : document.createTextNode(String(kids)));
}
function rid(p) { return p + Math.random().toString(36).slice(2, 8); }
function node(id) { for (var i = 0; i < G.nodes.length; i++) if (G.nodes[i].id === id) return G.nodes[i]; return null; }
// The When... card's triggers: the main one (G.trigger, the comment trigger whenever there is one) and the others
// (G.more: DM keywords, story replies, mentions), each with an id ("main" for the first).
function extras() { return G.more || (G.more = []); }
function allTrigs() { return [Object.assign({ id: "main" }, G.trigger)].concat(extras()); }
function trigLabel(t) { return SRC[t.source] + ((t.source === "comment" || t.source === "dm" || t.source === "story") && t.keyword && t.keyword !== "*" ? ": " + t.keyword : ""); }
function loadMetrics() {
  fetch("/admin/flows/" + B.id + "/metrics" + (kmVia ? "?via=" + encodeURIComponent(kmVia) : ""), { headers: { Accept: "application/json" } })
    .then(function (r) { if (!r.ok) throw r; return r.json(); })
    .then(function (m) { B.metrics = m; renderChrome(); })
    .catch(function () { /* the tiles keep the last numbers */ });
}
function trigById(id) { var m = extras().filter(function (x) { return x.id === id; })[0]; return m || G.trigger; }
function edgeFrom(id, port) { for (var i = 0; i < G.edges.length; i++) if (G.edges[i].from === id && G.edges[i].port === port) return G.edges[i]; return null; }
function stat(id) { return (B.stats && B.stats[id]) || {}; }
function pct(a, b) { return b ? (Math.round((1000 * a) / b) / 10).toLocaleString("pt-BR") + "%" : "n/d"; }
function fmt(n) { return (n || 0).toLocaleString("pt-BR"); }
function dur(s) {
  if (s % 86400 === 0) return [s / 86400, "d"];
  if (s % 3600 === 0) return [s / 3600, "h"];
  if (s % 60 === 0) return [s / 60, "m"];
  return [s, "s"];
}
var UNITS = { s: ["segundo", 1], m: ["minuto", 60], h: ["hora", 3600], d: ["dia", 86400] };
function durText(s) { var d = dur(s); return d[0] + " " + UNITS[d[1]][0] + (d[0] === 1 ? "" : "s"); }
function autoName(id) { for (var i = 0; i < B.automations.length; i++) if (String(B.automations[i].id) === String(id)) return B.automations[i].name; return "(escolha uma)"; }

// ---------- layout ----------
var top = h("div", { class: "fe-top" });
var probBox = h("div", { class: "fe-probs", hidden: true });
var vp = h("div", { class: "fe-vp" });
var world = h("div", { class: "fe-w" });
var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
var gEl = document.createElementNS("http://www.w3.org/2000/svg", "g");
svg.appendChild(gEl);
world.appendChild(svg);
var nodesEl = h("div");
world.appendChild(nodesEl);
vp.appendChild(world);
var panel = h("div", { class: "fe-pn", hidden: true });
var zoom = h("div", { class: "fe-zoom" }, [
  h("button", { type: "button", title: "Aumentar zoom", "aria-label": "Aumentar zoom", icon: "plus", onclick: function () { zoomAt(null, null, 1.2); } }),
  h("button", { type: "button", title: "Diminuir zoom", "aria-label": "Diminuir zoom", icon: "minus", onclick: function () { zoomAt(null, null, 1 / 1.2); } })
]);
vp.appendChild(zoom);
vp.appendChild(h("button", { type: "button", class: "fe-help", title: "Zoom e navegação", "aria-label": "Ajuda: zoom e navegação", icon: "help", onclick: function (e) { e.stopPropagation(); openHelp(); } }));
var addBtn = h("button", { type: "button", class: "fe-add", title: "Adicionar passo", "aria-label": "Adicionar passo", icon: "plusbig", onclick: function (e) { e.stopPropagation(); var r = vp.getBoundingClientRect(); openPicker(r.left + r.width / 2 - 130, r.top + 80, toWorld(r.left + r.width / 2 - 150, r.top + r.height / 2 - 80), null); } });
vp.appendChild(addBtn);
var ban = h("div", { class: "fe-ban", hidden: true });
vp.appendChild(ban);
var mid = h("div", { class: "fe-mid" });
var km = h("aside", { class: "fe-km", "aria-label": "Métricas principais", hidden: true });
var kmh = h("button", { type: "button", class: "fe-kmh", icon: "chevl", hidden: true, onclick: function (e) {
  e.stopPropagation();
  kmShut = !kmShut;
  try { localStorage.setItem("km", kmShut ? "shut" : "open"); } catch (x) {}
  renderChrome();
} });
root.appendChild(top);
root.appendChild(probBox);
root.appendChild(mid);
mid.appendChild(vp);
mid.appendChild(km);
mid.appendChild(kmh);
vp.appendChild(panel);

// ---------- published view: the bar, Key metrics, and the lists behind its tiles ----------
function published() { return viewing && status !== "draft"; }
function renderChrome() {
  var pub = published();
  addBtn.hidden = RO;
  ban.hidden = !pub;
  ban.className = "fe-ban" + (kmShut ? " wide" : "");
  ban.innerHTML = "";
  if (pub) add(ban, [h("span", { text: "Você está vendo a versão publicada" }), CAN ? h("button", { type: "button", text: "Editar", onclick: enterEdit }) : null]);
  km.hidden = kmh.hidden = !pub;
  km.className = "fe-km" + (kmShut ? " shut" : "");
  kmh.className = "fe-kmh" + (kmShut ? " shut" : "");
  kmh.setAttribute("aria-label", kmShut ? "Mostrar métricas" : "Ocultar métricas");
  kmh.setAttribute("aria-expanded", String(!kmShut));
  kmh.title = kmShut ? "Mostrar métricas" : "Ocultar métricas";
  if (!pub) return;
  var m = B.metrics || {};
  function tile(label, value, unit, set) {
    return h("button", { type: "button", class: "tile", onclick: function () { openContacts(set, label); } }, [
      h("span", { class: "lb", text: label }),
      h("span", { class: "v" }, [fmt(value), unit ? h("small", { text: unit }) : null]),
      h("span", { class: "go", icon: "chev" })
    ]);
  }
  km.innerHTML = "";
  add(km, [
    h("h2", { text: "Métricas principais" }),
    allTrigs().length > 1
      ? h("select", { class: "kmv", "aria-label": "Gatilho", onchange: function (e) { kmVia = e.target.value; loadMetrics(); } },
          [h("option", { value: "", text: "Todos os gatilhos" })].concat(allTrigs().map(function (t) { return h("option", { value: t.id, text: trigLabel(t), selected: kmVia === t.id }); })))
      : h("p", { class: "trg", text: SRC[G.trigger.source] || "" }),
    h("div", { class: "tiles" }, [
      tile("Envios", m.sends, "vezes", "all"),
      tile("Contatos únicos", m.contacts, null, "all"),
      tile("Abriram", m.opened, m.contacts ? pct(m.opened, m.contacts) : null, "opened"),
      tile("Clicaram", m.clicked, m.contacts ? pct(m.clicked, m.contacts) : null, "clicked")
    ]),
    h("p", { class: "hint", text: "Abriram conta as confirmações de leitura, que só algumas pessoas compartilham, então leia como \"pelo menos\". Clicaram é quem tocou em um botão ou link." })
  ]);
}
function dialog(title, extra) {
  var d = h("dialog", { class: "fe-dlg", "aria-label": title });
  var x = h("button", { type: "button", class: "x", "aria-label": "Fechar", icon: "close", onclick: function () { d.close(); } });
  add(d, h("div", { class: "hd" }, [h("h3", { text: title }), extra || null, x]));
  d.addEventListener("click", function (e) { if (e.target === d) d.close(); });
  d.addEventListener("close", function () { d.remove(); });
  document.body.appendChild(d);
  d.showModal();
  return d;
}
function openContacts(set, label) {
  var note = h("span", { text: "" });
  var input = h("input", { placeholder: "Etiquetar estes contatos", maxlength: 40, "aria-label": "Etiquetar estes contatos" });
  var form = CAN ? h("form", { onsubmit: function (e) {
    e.preventDefault();
    var tag = input.value.trim();
    if (!tag) return;
    api("tag", { set: set, tag: tag, via: kmVia }).then(function (j) {
      note.textContent = j.httpOk ? "Etiqueta \"" + j.tag + "\" aplicada a todos daqui" + (j.added ? " (" + fmt(j.added) + " novos)" : " (todos já tinham)") : "Não foi possível etiquetar. Tente de novo.";
      if (j.httpOk) input.value = "";
    });
  } }, input) : null;
  var d = dialog("Contatos", form);
  var body = h("div", { class: "bd" }, h("div", { class: "msg", text: "Carregando…" }));
  var foot = h("div", { class: "ft" }, [note]);
  add(d, [body, foot]);
  fetch("/admin/flows/" + B.id + "/contacts?set=" + set + (kmVia ? "&via=" + encodeURIComponent(kmVia) : ""), { headers: { Accept: "application/json" } })
    .then(function (r) { if (!r.ok) throw r; return r.json(); })
    .then(function (j) {
      body.innerHTML = "";
      if (!j.contacts.length) { add(body, h("div", { class: "msg", text: "Nenhum contato encontrado" })); return; }
      j.contacts.forEach(function (c) {
        var name = c.name || (c.username ? "@" + c.username : c.id);
        var av = h("span", { class: "av", style: "background:#5764fa" }, (name.replace(/^[^A-Za-z0-9]+/, "").charAt(0) || "?").toUpperCase());
        if (c.pic) { var img = h("img", { src: c.pic, alt: "", referrerpolicy: "no-referrer", loading: "lazy" }); img.addEventListener("error", function () { img.remove(); }); av.appendChild(img); }
        add(body, h("a", { class: "crow", href: "/admin/inbox/" + encodeURIComponent(c.id) }, [av, h("div", null, [h("b", { text: name }), c.name && c.username ? h("small", { text: "@" + c.username }) : null]), h("time", { "data-t": c.at, "data-day": true })]));
      });
      if (window.fmtTimes) window.fmtTimes(body);
      if (!note.textContent) note.textContent = label + ": " + fmt(j.total) + (j.total === 1 ? " pessoa" : " pessoas") + (j.total > j.contacts.length ? ", exibindo as " + j.contacts.length + " mais recentes" : "");
    })
    .catch(function () { body.innerHTML = ""; add(body, h("div", { class: "msg", text: "Não foi possível carregar a lista. Feche e tente de novo." })); });
}
// The "Zooming and panning" card: how this canvas behaves with a mouse and with a trackpad.
function openHelp() {
  var d = dialog("Zoom e navegação");
  var rows = {
    mouse: [["drag", "Navegar", "Clique e arraste no quadro, ou use a roda"], ["wheel", "Zoom", "Ctrl (ou ⌘) + roda, ou os botões + e −"]],
    trackpad: [["pad", "Navegar", "Role com dois dedos"], ["pinch", "Zoom", "Faça pinça com dois dedos"]]
  };
  var body = h("div", { class: "bd" });
  var tabs = h("div", { class: "dtabs", role: "tablist" });
  function show(k) {
    tabs.innerHTML = "";
    [["mouse", "Mouse"], ["trackpad", "Trackpad"]].forEach(function (t) {
      tabs.appendChild(h("button", { type: "button", role: "tab", "aria-selected": String(t[0] === k), text: t[1], onclick: function () { show(t[0]); } }));
    });
    body.innerHTML = "";
    rows[k].forEach(function (r) { add(body, h("div", { class: "hrow" }, [h("span", { icon: r[0] }), h("div", null, [h("b", { text: r[1] }), h("small", { text: r[2] })])])); });
  }
  show("mouse");
  add(d, [tabs, body, h("div", { class: "ft" }, [h("span", { text: "Perdeu o fluxo de vista?" }), h("button", { type: "button", class: "ghost", text: "Ajustar à tela", onclick: function () { fit(); draw(); d.close(); } })])]);
}
function enterEdit() {
  if (!CAN || !viewing) return;
  viewing = false; RO = false;
  G = JSON.parse(JSON.stringify(B.graph));
  lastSnap = JSON.stringify(G); undoStack = []; redoStack = [];
  sel = null; selEdge = null;
  try { history.replaceState(null, "", "#edit"); } catch (e) {}
  renderAll();
  requestAnimationFrame(function () { fit(); draw(); });
}
// Back to the published view once what's on screen is what's live.
function showPublished() {
  B.graph = JSON.parse(JSON.stringify(G)); B.published = null;
  viewing = true; RO = true;
  sel = null; selEdge = null;
  closePicker();
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  renderAll();
  requestAnimationFrame(function () { fit(); draw(); });
}
function renderAll() { renderTop(); renderChrome(); renderNodes(); renderPanel(); renderProblems(); }

// ---------- top bar ----------
function renderTop() {
  top.innerHTML = "";
  var name = h("input", { class: "nm", value: B.name, maxlength: 80, disabled: !CAN, "aria-label": "Nome da automação" });
  // As wide as its text, so the pencil sits right after the name (measured: an input's own sizing overshoots).
  function sizeName() {
    var c = sizeName.c || (sizeName.c = document.createElement("canvas").getContext("2d"));
    c.font = getComputedStyle(name).font || "500 14px sans-serif";
    name.style.width = Math.ceil(c.measureText(name.value || " ").width) + 12 + "px";
  }
  name.addEventListener("input", sizeName);
  name.addEventListener("change", function () {
    B.name = name.value.trim() || B.name;
    api("rename", { name: B.name });
  });
  var label = { live: "NO AR", off: "DESLIGADA", draft: "RASCUNHO" }[status];
  var savedText = !CAN ? "Somente leitura" : saveState === "saving" ? "Salvando…" : saveState === "error" ? "Não salvou, tentando de novo" : dirty && status !== "draft" ? "Alterações não publicadas" : "Salvo";
  var menuBox = h("div", { hidden: true });
  var menu = h("div", { class: "fe-menu" }, [h("button", { class: "ghost", title: "Mais", "aria-label": "Mais", onclick: function (e) { e.stopPropagation(); menuBox.hidden = !menuBox.hidden; } }, "⋯"), menuBox]);
  if (status !== "draft") add(menuBox, h("button", { onclick: toggleLive }, status === "live" ? "Desligar" : "Ligar"));
  if (dirty && status !== "draft") add(menuBox, h("button", { onclick: discard }, "Descartar alterações não publicadas"));
  add(menuBox, h("button", { onclick: function () { undo(); } }, "Desfazer"));
  add(menuBox, h("button", { onclick: function () { redo(); } }, "Refazer"));
  add(menuBox, h("button", { class: "dz", onclick: function () { if (confirm("Mover esta automação para a Lixeira?")) postForm("/admin/flows/" + B.id + "/delete"); } }, "Excluir"));
  add(top, [
    h("a", { class: "bk", href: "/admin/automations" + (B.folder ? "?folder=" + encodeURIComponent(B.folder) : ""), text: "Automações" }),
    h("span", { class: "sep", icon: "chev" }),
    name,
    CAN ? h("span", { class: "pen", icon: "pen", title: "Renomear", onclick: function () { name.focus(); name.select(); } }) : null,
    h("span", { class: "fe-st " + status, text: label }),
    h("span", { class: "sp" }),
    viewing
      ? (CAN ? h("button", { type: "button", class: "fe-edit", onclick: enterEdit }, [h("span", { icon: "pen", style: "display:grid" }), "Editar automação"]) : h("span", { class: "saved", text: savedText }))
      : [
          h("span", { class: "saved", text: savedText }),
          menu,
          h("button", { class: "ghost", onclick: openTest, title: "Rode em você mesmo por DM" }, "Testar"),
          h("button", { onclick: publish, disabled: status === "live" && !dirty }, status === "draft" ? "Pôr no ar" : "Publicar")
        ]
  ]);
  sizeName();
}
document.addEventListener("click", function () { var m = top.querySelector(".fe-menu>div"); if (m) m.hidden = true; });

// Test: a 6-digit code to DM the account from another one; the automation as it is right now runs on
// whoever sent it. Asking again gives a fresh code (and picks up edits made since).
function openTest() {
  var old = document.querySelector(".fe-test");
  if (old) old.remove();
  var codeEl = h("div", { class: "code", text: "···" });
  var to = h("span", { text: "sua conta do Instagram" });
  var note = h("p", { class: "nt", text: "" });
  var box = h("div", { class: "fe-test", role: "dialog", "aria-label": "Testar esta automação" }, [
    h("div", { class: "card" }, [
      h("button", { class: "x", "aria-label": "Fechar", onclick: function () { box.remove(); } }, "×"),
      h("h3", { text: "Testar esta automação" }),
      h("p", null, ["De outra conta do Instagram, envie este código por DM para ", to, ". A automação roda em você na hora, exatamente como está aqui, incluindo alterações não publicadas."]),
      h("div", { class: "row" }, [codeEl, h("button", { class: "ghost rf", title: "Novo código", "aria-label": "Novo código", onclick: load }, "↻")]),
      note,
      h("p", { class: "nt", text: "O código vale por 15 minutos, quantas vezes você quiser. Testes não contam nas estatísticas." })
    ])
  ]);
  box.addEventListener("click", function (e) { if (e.target === box) box.remove(); });
  document.body.appendChild(box);
  function load() {
    codeEl.textContent = "···";
    api("test", { graph: G }).then(function (j) {
      if (!j.httpOk || !j.code) { codeEl.textContent = "---"; note.textContent = "Não foi possível gerar o código. Tente de novo."; return; }
      codeEl.textContent = j.code;
      if (j.handle) to.textContent = "@" + j.handle;
      note.textContent = j.comment ? "Esta começa por um comentário. No teste, a primeira mensagem chega como DM normal em vez de resposta ao seu comentário." : "";
    });
  }
  load();
}

function renderProblems() {
  probBox.hidden = !problems.length;
  probBox.innerHTML = "";
  if (problems.length) add(probBox, [h("b", { text: "Ainda não dá para publicar:" }), h("ul", null, problems.map(function (p) { return h("li", { text: p }); }))]);
}

// ---------- cards ----------
function port(id, p) { return h("span", { class: "pt" + (edgeFrom(id, p) ? " on" : ""), "data-n": id, "data-p": p, title: RO ? null : "Arraste até o próximo passo" }); }
function statsRow(items) { return h("div", { class: "stats" }, items.map(function (i) { return h("div", null, [String(i[0]), h("small", { text: i[1] })]); })); }
function richText(t) {
  if (!t) return h("span", { class: "ph", text: "Adicione um texto" });
  var parts = t.split("{{SKOOL_LINK}}"), out = [];
  parts.forEach(function (p, i) { if (i) out.push(h("span", { class: "lk", text: B.link })); out.push(p); });
  return out;
}
function chips(kw) {
  return kw.split(",").map(function (k) { return k.trim(); }).filter(Boolean).map(function (k) { return h("span", { class: "chip", text: k === "*" ? "qualquer coisa" : k }); });
}
function trigText(t) {
  var any = t.keyword.split(",").some(function (k) { return k.trim() === "*"; }) || !t.keyword.trim();
  switch (t.source) {
    case "comment": return [(t.media_id === "next" ? "A pessoa comenta no próximo post ou reel" : t.media_id ? "A pessoa comenta num post ou reel específico" : "A pessoa comenta em qualquer post ou reel") + (any ? "" : " e o comentário contém "), any ? null : chips(t.keyword)];
    case "dm": return ["A pessoa envia uma mensagem" + (any ? "" : " que contém "), any ? null : chips(t.keyword)];
    case "story": return [(t.media_id ? "A pessoa responde a um story específico" : "A pessoa responde ao seu story") + (any ? "" : " com "), any ? null : chips(t.keyword)];
    default: return [SRC[t.source]];
  }
}
function head(n) {
  if (n.kind === "trigger") return h("div", { class: "hd" }, [h("span", { class: "ic", icon: "bolt" }), "Quando…"]);
  var k = KINDS[n.kind], title = k.t;
  if (n.kind === "message") title += " #" + (G.nodes.filter(function (x) { return x.kind === "message"; }).indexOf(n) + 1);
  return h("div", { class: "hd" }, [h("span", { class: "ic", icon: k.ic }), h("div", null, [n.kind === "message" ? h("small", { text: "Instagram" }) : null, title])]);
}
function nextRow(n, label) { return h("div", { class: "ft" }, [label || "Próximo passo", port(n.id, "next")]); }

function card(n) {
  var st = stat(n.id), d = n.data, body = [], foot = null;
  if (n.kind === "trigger") {
    body.push(statsRow([[fmt(st.sent), "Execuções"]]));
    var many = allTrigs().length > 1;
    allTrigs().forEach(function (t) {
      body.push(h("div", { class: "trg" + (many && sel === "trigger" && curTrig === t.id ? " cur" : ""), "data-trig": t.id }, trigText(t).concat(t.auto ? [h("small", { class: "auto", text: "Adicionado automaticamente" })] : [])));
    });
    if (!RO && allTrigs().length < 10) body.push(h("div", { class: "add-trig", text: "+ Novo gatilho", tabindex: "0", role: "button" }));
    foot = nextRow(n, "Então");
  } else if (n.kind === "message") {
    var sent = st.sent || 0, ports = st.ports || {};
    body.push(statsRow([[fmt(sent), "Enviadas"], [pct(st.opened || 0, sent), "Abriram"], [pct(st.clicked || 0, sent), "Clicaram"]]));
    d.bubbles.forEach(function (b) {
      body.push(h("div", { class: "bb" }, [h("div", { class: "tx" }, richText(b.text))].concat(b.buttons.map(function (x) {
        return h("div", { class: "bt" }, [x.title || "Botão", x.url !== undefined ? h("span", { icon: "link" }) : null, sent ? h("small", { text: "CTR " + pct(ports[x.id] || 0, sent) }) : null, x.url === undefined ? port(n.id, x.id) : null]);
      }))));
    });
    d.quick_replies.forEach(function (q) { body.push(h("div", { class: "qr" }, [q.title || "Resposta rápida", sent ? h("small", { text: pct(ports[q.id] || 0, sent) }) : null, port(n.id, q.id)])); });
    foot = nextRow(n);
  } else if (n.kind === "delay") {
    body.push(statsRow([[fmt((st.waiting || 0) + (st.passed || 0)), "Total"], [fmt(st.waiting), "Esperando"], [fmt(st.passed), "Passaram"]]));
    body.push(h("div", { class: "ln" }, ["Espera ", h("b", { text: durText(d.seconds) }), " e depois continua"]));
    body.push(h("div", { class: "ln" }, h("small", { text: "Cancelada se a pessoa escrever nesse meio tempo" })));
    foot = nextRow(n);
  } else if (n.kind === "condition") {
    var p = st.ports || {};
    body.push(h("div", { class: "ln" }, h("small", { text: d.match === "any" ? "Qualquer uma destas" : "Todas estas" })));
    d.rules.forEach(function (r) { body.push(h("div", { class: "ln", text: ruleText(r) })); });
    body.push(h("div", { class: "br" }, [h("span", null, ["Sim ", h("small", { text: fmt(p.yes) })]), port(n.id, "yes")]));
    body.push(h("div", { class: "br" }, [h("span", null, ["Senão ", h("small", { text: fmt(p.no) })]), port(n.id, "no")]));
  } else if (n.kind === "action") {
    d.actions.forEach(function (a) { body.push(h("div", { class: "ln" }, [h("small", { text: ACTS[a.type].replace(" (encerra o fluxo)", "") }), h("div", { text: actText(a) })])); });
    if (!d.actions.some(function (a) { return a.type === "handoff"; })) foot = nextRow(n);
  } else if (n.kind === "randomizer") {
    var vp2 = st.ports || {}, tot = d.variants.reduce(function (s, v) { return s + v.weight; }, 0);
    d.variants.forEach(function (v) { body.push(h("div", { class: "br" }, [h("span", null, [v.label + " ", h("small", { text: (tot ? Math.round((100 * v.weight) / tot) : 0) + "% · " + fmt(vp2[v.id]) })]), port(n.id, v.id)])); });
  }
  var el = h("div", { class: "nd " + n.kind + (sel === n.id ? " sel" : ""), "data-id": n.id }, [h("span", { class: "in" }), head(n), h("div", { class: "bd" }, body), foot]);
  el.style.left = n.x + "px";
  el.style.top = n.y + "px";
  el.tabIndex = 0;
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", el.querySelector(".hd").textContent + ": Enter abre");
  el.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (e.target.classList.contains("add-trig")) addTrigger();
    else select(n.id);
  });
  // Focus must not scroll the canvas out from under its own pan: undo that, then pan the step into view.
  el.addEventListener("focusin", function () {
    vp.scrollLeft = vp.scrollTop = 0;
    var a = el.getBoundingClientRect(), b = vp.getBoundingClientRect();
    if (a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom) return;
    view.x += b.left + b.width / 2 - a.left - a.width / 2;
    view.y += b.top + b.height / 2 - a.top - a.height / 2;
    apply();
  });
  return el;
}
function ruleText(r) {
  var not = r.op === "not";
  switch (r.field) {
    case "tag": return (not ? "Não tem a etiqueta " : "Tem a etiqueta ") + (r.value || "…");
    case "stage": return "Etapa " + (not ? "não é " : "é ") + (B.stageNames[r.value] || r.value || "…");
    case "keyword": return "Última mensagem " + (not ? "não contém " : "contém ") + (r.value || "…");
    case "follows": return not ? "Não segue você" : "Segue você";
    case "paused": return not ? "A IA está ligada para a pessoa" : "A IA está pausada para a pessoa";
  }
  return "";
}
function actText(a) {
  if (a.type === "start_automation") return autoName(a.value);
  if (a.type === "pause_ai" || a.type === "resume_ai" || a.type === "handoff") return a.type === "handoff" ? "A IA assume daqui" : "";
  if (a.type === "set_stage") return B.stageNames[a.value] || a.value || "…";
  return a.value || "…";
}

function renderNodes() {
  nodesEl.innerHTML = "";
  G.nodes.forEach(function (n) { nodesEl.appendChild(card(n)); });
  draw();
}

// ---------- edges ----------
var tmp = null; // {from, port, x, y} while dragging a new connection
function portXY(id, p) {
  var el = nodesEl.querySelector('.pt[data-n="' + id + '"][data-p="' + p + '"]');
  var n = node(id);
  if (!el || !n) return null;
  var x = el.offsetWidth / 2, y = el.offsetHeight / 2, e = el;
  while (e && !e.classList.contains("nd")) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
  return { x: n.x + x, y: n.y + y };
}
function curve(a, b) {
  var dx = Math.max(50, Math.abs(b.x - a.x) / 2);
  return "M" + a.x + " " + a.y + " C" + (a.x + dx) + " " + a.y + " " + (b.x - dx) + " " + b.y + " " + b.x + " " + b.y;
}
// A connection to a card that isn't to the right (a loop like "I followed" -> the follow check again, or a card
// placed underneath) would run behind cards, so it goes around them: out to the right, through the gap between
// the two cards (or under both when they overlap), and into the input from the left, with rounded corners.
function rects() {
  var out = {};
  nodesEl.querySelectorAll(".nd").forEach(function (el) { var n = node(el.dataset.id); out[n.id] = { l: n.x - 12, r: n.x + el.offsetWidth + 12, t: n.y - 12, b: n.y + el.offsetHeight + 12 }; });
  return out;
}
function rounded(p) {
  var d = "M" + p[0].x + " " + p[0].y;
  for (var i = 1; i < p.length - 1; i++) {
    var a = p[i - 1], c = p[i], n = p[i + 1];
    var l1 = Math.hypot(c.x - a.x, c.y - a.y), l2 = Math.hypot(n.x - c.x, n.y - c.y), r = Math.min(18, l1 / 2, l2 / 2);
    if (!l1 || !l2) continue;
    d += " L" + (c.x - ((c.x - a.x) / l1) * r) + " " + (c.y - ((c.y - a.y) / l1) * r) + " Q" + c.x + " " + c.y + " " + (c.x + ((n.x - c.x) / l2) * r) + " " + (c.y + ((n.y - c.y) / l2) * r);
  }
  var z = p[p.length - 1];
  return d + " L" + z.x + " " + z.y;
}
function around(a, b, from, to, R) {
  var s = R[from], t = R[to], x1 = a.x + 26, x2 = b.x - 26, lo = Math.min(x1, x2), hi = Math.max(x1, x2);
  function clear(y) {
    for (var id in R) {
      var c = R[id];
      if (c.t < y && y < c.b && c.l < hi && c.r > lo) return false; // the run along y
      if (id !== from && c.l < x1 && x1 < c.r && c.t < Math.max(a.y, y) && c.b > Math.min(a.y, y)) return false; // the leg out
      if (id !== to && c.l < x2 && x2 < c.r && c.t < Math.max(b.y, y) && c.b > Math.min(b.y, y)) return false; // the leg in
    }
    return true;
  }
  var under = -1e9, over = 1e9;
  for (var id in R) if (R[id].l < hi && R[id].r > lo) { under = Math.max(under, R[id].b); over = Math.min(over, R[id].t); }
  var tries = [];
  if (t.t > s.b) tries.push((s.b + t.t) / 2);
  if (s.t > t.b) tries.push((t.b + s.t) / 2);
  tries.push(under + 24, over - 24);
  var y = tries.filter(clear)[0];
  if (y === undefined) y = under + 24;
  return { d: rounded([a, { x: x1, y: a.y }, { x: x1, y: y }, { x: x2, y: y }, { x: x2, y: b.y }, b]), mid: { x: (x1 + x2) / 2, y: y }, pts: [{ x: x1, y: y }, { x: x2, y: y }] };
}
function draw() {
  var paths = [], pts = [], R = null;
  G.edges.forEach(function (e) {
    var a = portXY(e.from, e.port), t = node(e.to);
    if (!a || !t) return;
    var b = { x: t.x - 1, y: t.y + 27 };
    if (b.x < a.x + 30) {
      var l = around(a, b, e.from, e.to, R || (R = rects()));
      paths.push({ d: l.d, e: e, mid: l.mid, loop: true });
      pts.push(a, b, l.pts[0], l.pts[1]);
      return;
    }
    paths.push({ d: curve(a, b), e: e, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
    pts.push(a, b);
  });
  if (tmp) { var a = portXY(tmp.from, tmp.port); if (a) { paths.push({ d: curve(a, tmp), tmp: true }); pts.push(a, tmp); } }
  var minX = 0, minY = 0, maxX = 1, maxY = 1;
  pts.forEach(function (p) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); });
  minX -= 200; minY -= 200; maxX += 200; maxY += 200;
  svg.style.left = minX + "px"; svg.style.top = minY + "px";
  svg.setAttribute("width", maxX - minX); svg.setAttribute("height", maxY - minY);
  gEl.setAttribute("transform", "translate(" + -minX + "," + -minY + ")");
  gEl.innerHTML = "";
  var old = world.querySelector(".edel");
  if (old) old.remove();
  paths.forEach(function (p) {
    var on = selEdge && p.e && selEdge.from === p.e.from && selEdge.port === p.e.port;
    var v = document.createElementNS("http://www.w3.org/2000/svg", "path");
    v.setAttribute("d", p.d);
    v.setAttribute("class", p.tmp ? "tmp" : "e" + (on ? " on" : ""));
    gEl.appendChild(v);
    if (p.tmp || RO) return;
    var hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.setAttribute("d", p.d);
    hit.setAttribute("class", "hit");
    hit.dataset.from = p.e.from;
    hit.dataset.port = p.e.port;
    gEl.appendChild(hit);
    if (on) {
      var del = h("button", { class: "edel", title: "Remover esta conexão", "aria-label": "Remover esta conexão", onpointerdown: function (ev) { ev.stopPropagation(); }, onclick: function () { removeEdge(p.e.from, p.e.port); } }, "×");
      del.style.left = p.mid.x + "px";
      del.style.top = p.mid.y + "px";
      world.appendChild(del);
    }
  });
}
function setEdge(from, p, to) {
  G.edges = G.edges.filter(function (e) { return !(e.from === from && e.port === p); });
  G.edges.push({ from: from, port: p, to: to });
  changed(true);
}
function removeEdge(from, p) {
  G.edges = G.edges.filter(function (e) { return !(e.from === from && e.port === p); });
  selEdge = null;
  changed(true);
}

// ---------- view ----------
function apply() {
  world.style.transform = "translate(" + view.x + "px," + view.y + "px) scale(" + view.z + ")";
}
function toWorld(cx, cy) { var r = vp.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z }; }
function zoomAt(cx, cy, f) {
  var r = vp.getBoundingClientRect();
  var px = cx == null ? r.width / 2 : cx - r.left, py = cy == null ? r.height / 2 : cy - r.top;
  var z = Math.min(2, Math.max(0.2, view.z * f));
  var wx = (px - view.x) / view.z, wy = (py - view.y) / view.z;
  view.z = z;
  view.x = px - wx * z;
  view.y = py - wy * z;
  apply();
}
function fit() {
  var r = vp.getBoundingClientRect(), minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  nodesEl.querySelectorAll(".nd").forEach(function (el) {
    var n = node(el.dataset.id);
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + el.offsetWidth + 30); maxY = Math.max(maxY, n.y + el.offsetHeight);
  });
  if (minX > maxX) return;
  var phone = r.width < 768, left = published() && !kmShut && !phone ? 380 : 0; // the Key metrics panel covers the left edge
  var pad = phone ? 24 : 40, w = r.width - left - 2 * pad - (phone ? 0 : 60), hh = r.height - 2 * pad - (phone ? 80 : 0);
  var W = maxX - minX, H = maxY - minY;
  // Zoomed out past readable, a long flow starts at its When... card instead (scroll or pinch for the rest).
  view.z = Math.min(1, Math.max(phone ? 0.5 : 0.3, Math.min(w / W, hh / H)));
  view.x = left + (W * view.z <= w ? pad + (w - W * view.z) / 2 - minX * view.z : pad - minX * view.z);
  view.y = H * view.z <= hh ? pad + (hh - H * view.z) / 2 - minY * view.z : pad - minY * view.z;
  apply();
}

// ---------- gestures: pan, pinch, drag cards, connect ports ----------
// Every pointer that goes down on the canvas is captured by it, so its moves and its release come back here even
// when they happen over the top bar, the panel or outside the window. A release that never arrives anyway (lost
// capture, a mouse whose buttons are already up on the next move) still ends the gesture where it was last seen.
var touches = {}, gest = null;
function count() { return Object.keys(touches).length; }
vp.addEventListener("pointerdown", function (e) {
  if (e.button > 0 || e.target.closest(".fe-zoom,.fe-help,.fe-ban,.fe-add,.fe-pn,.edel,.fe-pick")) return;
  closePicker();
  if (tmp) { tmp = null; draw(); }
  touches[e.pointerId] = { x: e.clientX, y: e.clientY };
  try { vp.setPointerCapture(e.pointerId); } catch (x) { /* synthetic or already gone */ }
  if (count() === 2) {
    var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
    var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gest = { type: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: view.z, w: toWorld(mid.x, mid.y) };
    tmp = null;
    draw();
    return;
  }
  if (count() > 2) return;
  var t = e.target, pt = t.closest(".pt"), nd = t.closest(".nd"), hit = t.closest("path.hit");
  var base = { pid: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY };
  if (pt && !RO) gest = Object.assign(base, { type: "connect", from: pt.dataset.n, port: pt.dataset.p, pt: pt });
  else if (nd) {
    var n = node(nd.dataset.id), tr = t.closest("[data-trig]");
    gest = Object.assign(base, { type: "node", id: n.id, el: nd, ox: n.x, oy: n.y, trig: tr ? tr.dataset.trig : null, addTrig: !!t.closest(".add-trig") });
  }
  else if (hit) { selEdge = { from: hit.dataset.from, port: hit.dataset.port }; draw(); gest = null; return; }
  else gest = Object.assign(base, { type: "pan", ox: view.x, oy: view.y });
  e.preventDefault();
});
function move(e) {
  if (!touches[e.pointerId]) return;
  // A mouse that moves with no button down was released somewhere we never heard about.
  if (e.pointerType === "mouse" && e.buttons === 0 && gest && gest.type !== "pinch") { up(e); return; }
  touches[e.pointerId] = { x: e.clientX, y: e.clientY };
  if (!gest) return;
  if (gest.type === "pinch") {
    if (count() < 2) return;
    var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
    var r = vp.getBoundingClientRect(), mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
    view.z = Math.min(2, Math.max(0.2, (gest.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / gest.d0));
    view.x = mid.x - gest.w.x * view.z;
    view.y = mid.y - gest.w.y * view.z;
    apply();
    return;
  }
  if (e.pointerId !== gest.pid) return;
  gest.lx = e.clientX;
  gest.ly = e.clientY;
  var dx = e.clientX - gest.sx, dy = e.clientY - gest.sy;
  if (!gest.moved && Math.hypot(dx, dy) < 5) return;
  gest.moved = true;
  if (gest.type === "pan") { vp.classList.add("panning"); view.x = gest.ox + dx; view.y = gest.oy + dy; apply(); }
  else if (gest.type === "node" && !RO) {
    var n = node(gest.id);
    n.x = Math.round(gest.ox + dx / view.z);
    n.y = Math.round(gest.oy + dy / view.z);
    gest.el.style.left = n.x + "px";
    gest.el.style.top = n.y + "px";
    draw();
  } else if (gest.type === "connect") {
    var w = toWorld(e.clientX, e.clientY);
    tmp = { from: gest.from, port: gest.port, x: w.x, y: w.y };
    draw();
  }
}
function up(e) {
  if (!touches[e.pointerId]) return;
  delete touches[e.pointerId];
  try { if (vp.hasPointerCapture(e.pointerId)) vp.releasePointerCapture(e.pointerId); } catch (x) { /* fine */ }
  vp.classList.remove("panning");
  var g = gest;
  if (g && g.type === "pinch") { if (!count()) gest = null; return; }
  if (!g || g.pid !== e.pointerId) return;
  gest = null;
  // Cancelled, or released where we can't see: the last known position counts, and a connection isn't made.
  var lost = e.type === "pointercancel" || e.type === "lostpointercapture" || (e.pointerType === "mouse" && e.type === "pointermove");
  var x = lost ? g.lx : e.clientX, y = lost ? g.ly : e.clientY;
  if (g.type === "pan" && !g.moved) { select(null); selEdge = null; draw(); }
  else if (g.type === "node") {
    if (g.moved) { if (!RO) changed(false); }
    else if (!lost && g.addTrig && !RO) addTrigger();
    else if (!lost) { if (g.trig) curTrig = g.trig; select(g.id); if (g.id === "trigger") renderNodes(); }
  }
  else if (g.type === "connect") {
    tmp = null;
    draw();
    if (e.type === "pointercancel") return;
    var w = toWorld(x, y);
    if (!g.moved) { var r = g.pt.getBoundingClientRect(); openPicker(r.right + 12, r.top - 20, { x: w.x + 70, y: w.y - 30 }, { from: g.from, port: g.port }); return; }
    var over = document.elementFromPoint(x, y), nd = over && over.closest(".nd");
    if (nd && nd.dataset.id !== g.from && nd.dataset.id !== "trigger") setEdge(g.from, g.port, nd.dataset.id);
    else if (!nd && over && vp.contains(over) && !over.closest(".fe-zoom,.fe-help,.fe-ban,.fe-add,.fe-pn")) openPicker(x + 8, y - 20, { x: w.x + 20, y: w.y - 30 }, { from: g.from, port: g.port });
  }
}
window.addEventListener("pointermove", move);
window.addEventListener("pointerup", up);
window.addEventListener("pointercancel", up);
vp.addEventListener("lostpointercapture", up);
vp.addEventListener("wheel", function (e) {
  if (e.target.closest(".fe-pn,.fe-pick")) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
  else { view.x -= e.deltaX; view.y -= e.deltaY; apply(); }
}, { passive: false });
// Safari's trackpad pinch
vp.addEventListener("gesturestart", function (e) { e.preventDefault(); gest = { type: "gesture", z0: view.z }; });
vp.addEventListener("gesturechange", function (e) { e.preventDefault(); if (gest && gest.type === "gesture") zoomAt(e.clientX, e.clientY, (gest.z0 * e.scale) / view.z); });
document.addEventListener("keydown", function (e) {
  var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing && !RO) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (e.key === "Escape") { closePicker(); select(null); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && !typing && !RO) {
    if (selEdge) removeEdge(selEdge.from, selEdge.port);
    else if (sel && sel !== "trigger") removeNode(sel);
  }
});

// ---------- adding steps ----------
function closePicker() { if (picker) { picker.remove(); picker = null; } }
function openPicker(cx, cy, at, link) {
  closePicker();
  var r = root.getBoundingClientRect();
  picker = h("div", { class: "fe-pick" }, Object.keys(KINDS).map(function (k) {
    return h("button", { onclick: function () { closePicker(); addNode(k, at, link); } }, [h("span", { class: "ic", icon: KINDS[k].ic }), h("div", null, [KINDS[k].t, h("small", { text: KINDS[k].d })])]);
  }));
  picker.style.left = Math.max(8, Math.min(cx - r.left, r.width - 270)) + "px";
  root.appendChild(picker);
  picker.style.top = Math.max(60, Math.min(cy - r.top, r.height - picker.offsetHeight - 8)) + "px";
}
function blank(kind) {
  switch (kind) {
    case "message": return { bubbles: [{ text: "", buttons: [] }], quick_replies: [] };
    case "delay": return { seconds: 3600 };
    case "condition": return { match: "all", rules: [{ field: "tag", op: "is", value: "" }] };
    case "action": return { actions: [{ type: "add_tag", value: "" }] };
    case "randomizer": return { variants: [{ id: rid("v"), label: "A", weight: 50 }, { id: rid("v"), label: "B", weight: 50 }] };
  }
}
function addNode(kind, at, link) {
  var n = { id: rid("n"), kind: kind, x: Math.round(at.x), y: Math.round(at.y), data: blank(kind) };
  G.nodes.push(n);
  if (link) G.edges = G.edges.filter(function (e) { return !(e.from === link.from && e.port === link.port); }).concat([{ from: link.from, port: link.port, to: n.id }]);
  sel = n.id;
  changed(true);
}
function removeNode(id) {
  G.nodes = G.nodes.filter(function (n) { return n.id !== id; });
  G.edges = G.edges.filter(function (e) { return e.from !== id && e.to !== id; });
  if (sel === id) sel = null;
  changed(true);
}
function duplicate(id) {
  var n = node(id), c = JSON.parse(JSON.stringify(n));
  c.id = rid("n"); c.x += 40; c.y += 40;
  (c.data.bubbles || []).forEach(function (b) { b.buttons.forEach(function (x) { x.id = rid("b"); }); });
  (c.data.quick_replies || []).forEach(function (q) { q.id = rid("q"); });
  (c.data.variants || []).forEach(function (v) { v.id = rid("v"); });
  G.nodes.push(c);
  sel = c.id;
  changed(true);
}
// Ports that no longer exist (a removed button) lose their edges.
function prune() {
  var ok = {};
  G.nodes.forEach(function (n) {
    var ps = ["next"];
    if (n.kind === "message") { n.data.bubbles.forEach(function (b) { b.buttons.forEach(function (x) { if (x.url === undefined) ps.push(x.id); }); }); n.data.quick_replies.forEach(function (q) { ps.push(q.id); }); }
    if (n.kind === "condition") ps = ["yes", "no"];
    if (n.kind === "randomizer") ps = n.data.variants.map(function (v) { return v.id; });
    ps.forEach(function (p) { ok[n.id + " " + p] = 1; });
  });
  G.edges = G.edges.filter(function (e) { return ok[e.from + " " + e.port] && node(e.to); });
}

// ---------- the side panel ----------
function select(id) {
  sel = id;
  nodesEl.querySelectorAll(".nd").forEach(function (el) { el.classList.toggle("sel", el.dataset.id === id); });
  renderPanel();
}
function inp(val, on, a) {
  var e = h(a && a.rows ? "textarea" : "input", Object.assign({ value: val == null ? "" : val, disabled: RO }, a || {}));
  e.addEventListener("input", function () { on(e.value); changed(false); });
  return e;
}
function pick(val, opts, on, a) {
  var e = h("select", Object.assign({ disabled: RO }, a || {}), Object.keys(opts).map(function (k) { return h("option", { value: k, selected: String(k) === String(val) }, opts[k]); }));
  e.addEventListener("change", function () { on(e.value); changed(true); });
  return e;
}
function lbl(t, extra) { return h("label", null, [t, extra || null]); }
function xBtn(on, title) { return RO ? null : h("button", { class: "x", title: title || "Remover", "aria-label": title || "Remover", onclick: function () { on(); changed(true); } }, "×"); }
function more(t, on, dis) { return RO ? null : h("button", { class: "lnk", disabled: !!dis, onclick: function () { on(); changed(true); } }, t); }
function tagList() { return h("datalist", { id: "fe-tags" }, B.tags.map(function (t) { return h("option", { value: t }); })); }
function stageOpts() { var o = {}; B.stages.forEach(function (s) { o[s] = B.stageNames[s] || s; }); return o; }
function autoOpts() { var o = { "": "Escolha uma automação" }; B.automations.forEach(function (a) { if (String(a.id) !== String(B.id)) o[a.id] = a.name; }); return o; }

function addTrigger() {
  var x = { id: rid("t"), source: "dm", keyword: "", media_id: null, public_reply: null };
  extras().push(x);
  curTrig = x.id;
  sel = "trigger";
  changed(true);
}
function removeTrigger() {
  if (curTrig === "main") {
    var first = extras().shift();
    G.trigger = { source: first.source, keyword: first.keyword, media_id: first.media_id, public_reply: first.public_reply };
  } else G.more = extras().filter(function (x) { return x.id !== curTrig; });
  curTrig = "main";
  changed(true);
}
// An extra trigger can be a DM keyword, a story reply or a mention. Picking "comment" for one makes it the main
// trigger (one comment trigger per automation) and moves the old main one into its place.
function setSource(t, v) {
  if (v === "comment" && t !== G.trigger) {
    var old = G.trigger;
    G.trigger = { source: "comment", keyword: t.keyword === "*" ? "" : t.keyword, media_id: null, public_reply: null };
    t.source = old.source; t.keyword = old.keyword; t.media_id = old.media_id; t.public_reply = null;
    delete t.auto; // the row now holds the old main trigger, which nobody added automatically
    curTrig = "main";
    return;
  }
  if (v !== t.source) t.media_id = null;
  t.source = v;
  if (v === "mention" || v === "welcome" || v === "none") t.keyword = "*"; else if (t.keyword === "*") t.keyword = "";
}
function triggerForm() {
  var t = trigById(curTrig), out = [], list = allTrigs(), main = t === G.trigger;
  if (main) curTrig = "main";
  var opts = SRC;
  if (!main || list.length > 1) {
    opts = {};
    Object.keys(SRC).forEach(function (k) {
      if (main ? k !== "welcome" && k !== "none" : k === "dm" || k === "story" || k === "mention" || (k === "comment" && G.trigger.source !== "comment")) opts[k] = SRC[k];
    });
  }
  out.push(lbl(list.length > 1 ? "Gatilho " + (list.map(function (x) { return x.id; }).indexOf(curTrig) + 1) + " de " + list.length : "Quando…"), pick(t.source, opts, function (v) { setSource(t, v); }));
  if (t.auto) out.push(h("p", { class: "hint", text: "O Ecoa adicionou isto quando o Instagram começou a recusar as DMs de comentários deste post, porque a resposta pública pede para mandar a palavra-chave por DM. Ele só responde a uma DM que seja apenas essa palavra, não uma frase que a contenha. Remova se não quiser." }));
  if (t.source === "dm") out.push(h("p", { class: "hint", text: "Uma palavra-chave de DM só pode iniciar uma automação no ar, então a mesma palavra não pode estar em duas." }));
  if (t.source === "comment" || t.source === "dm" || t.source === "story") {
    out.push(lbl("Palavras-chave"), inp(t.keyword === "*" && t.source !== "story" ? "*" : t.keyword, function (v) { t.keyword = v; }, { placeholder: "guia, ia   (* = qualquer coisa)" }));
    out.push(h("p", { class: "hint", text: "Separadas por vírgula. Palavras inteiras, maiúsculas ou minúsculas. * vale para qualquer coisa." }));
  }
  if (t.source === "comment") {
    var media = { "": "Qualquer post ou reel", next: "Próximo post ou reel" };
    B.media.forEach(function (m) { media[m.id] = m.label; });
    if (t.media_id && !media[t.media_id]) media[t.media_id] = "Post " + t.media_id;
    out.push(lbl("Qual post"), pick(t.media_id || "", media, function (v) { t.media_id = v || null; }));
    if (t.media_id === "next") out.push(h("p", { class: "hint", text: "Espera o primeiro post ou reel que você publicar depois que isto for ao ar e fica nele. Só uma automação pode esperar o próximo post de cada vez." }));
    out.push(lbl("Resposta pública no comentário (opcional, uma por linha, sorteada)"), inp(t.public_reply || "", function (v) { t.public_reply = v || null; }, { rows: 3, placeholder: "enviei 📩\nolha suas DMs" }));
    out.push(h("p", { class: "hint", text: "O Instagram permite uma resposta privada por comentário: sai o primeiro texto da primeira mensagem, e o resto do fluxo espera a pessoa tocar num botão ou responder." }));
  }
  if (t.source === "story") {
    var up = B.stories.slice().reverse(), stories = { "": "Qualquer story" }; // oldest first, numbered in the order they were posted
    up.forEach(function (s, i) {
      stories[s.id] = "Story " + (i + 1) + " de " + up.length + (s.at ? " · " + new Date(s.at).toLocaleString("pt-BR", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "") + (s.video ? " · vídeo" : "");
    });
    if (t.media_id && !stories[t.media_id]) stories[t.media_id] = "Story " + t.media_id + " (não está mais no ar)";
    out.push(lbl("Qual story"), pick(t.media_id || "", stories, function (v) { t.media_id = v || null; }));
    var shown = up.filter(function (s) { return s.id === t.media_id && s.img; })[0];
    if (shown) out.push(h("img", { class: "story-prev", src: shown.img, alt: "" }));
    out.push(h("p", { class: "hint", text: "Stories no ar agora (últimas 24 horas). Escolha um e só respostas a ele rodam isto; a palavra-chave * vale para qualquer resposta." }));
  }
  if (t.source === "welcome") out.push(h("p", { class: "hint", text: "Roda na primeira DM de alguém quando nenhuma automação de palavra-chave bateu." }));
  if (t.source === "none") out.push(h("p", { class: "hint", text: "Começa só por uma resposta rápida, iniciador de conversa, item do menu principal ou pela ação Iniciar de outra automação." }));
  return out;
}
function messageForm(n) {
  var d = n.data, out = [];
  d.bubbles.forEach(function (b, i) {
    var cnt = h("span", { class: "cnt" });
    function count() { var max = b.buttons.length ? 640 : 1000; cnt.textContent = b.text.length + " / " + max; cnt.className = "cnt" + (b.text.length > max ? " bad" : ""); }
    count();
    var ta = inp(b.text, function (v) { b.text = v; count(); }, { rows: 4, maxlength: 1000, placeholder: "e aí! toca no botão abaixo que eu te mando" });
    var g = h("div", { class: "grp" }, [
      h("div", { class: "rw" }, [lbl("Texto " + (i + 1), cnt), d.bubbles.length > 1 ? xBtn(function () { d.bubbles.splice(i, 1); }, "Remover este texto") : null]),
      ta,
      RO ? null : h("button", { class: "lnk", onclick: function () { var p = ta.selectionStart || ta.value.length; b.text = b.text.slice(0, p) + "{{SKOOL_LINK}}" + b.text.slice(p); renderPanel(); changed(false); } }, "+ Link do Skool")
    ]);
    b.buttons.forEach(function (x, j) {
      g.appendChild(h("div", { class: "rw" }, [
        inp(x.title, function (v) { x.title = v; }, { maxlength: 20, placeholder: "Título do botão" }),
        pick(x.url === undefined ? "next" : "url", { next: "Próximo passo", url: "Abrir link" }, function (v) { if (v === "url") x.url = x.url || ""; else delete x.url; }),
        xBtn(function () { b.buttons.splice(j, 1); })
      ]));
      if (x.url !== undefined) g.appendChild(inp(x.url, function (v) { x.url = v; }, { placeholder: "https://...  ou {{SKOOL_LINK}}" }));
    });
    add(g, more("+ Adicionar botão", function () { b.buttons.push({ id: rid("b"), title: "", url: undefined }); }, b.buttons.length >= 3));
    out.push(g);
  });
  out.push(more("+ Adicionar texto", function () { d.bubbles.push({ text: "", buttons: [] }); }, d.bubbles.length >= 10));
  var q = h("div", { class: "grp" }, [lbl("Respostas rápidas"), h("p", { class: "hint", text: "Opções tocáveis abaixo do último texto (máximo 13, 20 caracteres). Só no app do Instagram, não no computador. Se o texto tiver um botão, aparecem como botões (máximo 3 no total)." })]);
  d.quick_replies.forEach(function (r, j) { q.appendChild(h("div", { class: "rw" }, [inp(r.title, function (v) { r.title = v; }, { maxlength: 20, placeholder: "Quero sim" }), xBtn(function () { d.quick_replies.splice(j, 1); })])); });
  add(q, more("+ Resposta rápida", function () { d.quick_replies.push({ id: rid("q"), title: "" }); }, d.quick_replies.length >= 13));
  out.push(q);
  out.push(h("p", { class: "hint", text: "Cada botão de próximo passo e resposta rápida tem seu próprio conector no cartão: arraste até o que deve acontecer no toque. Próximo passo roda logo após o envio." }));
  return out;
}
function delayForm(n) {
  var d = dur(n.data.seconds), unit = d[1], val = d[0];
  function set() { n.data.seconds = Math.max(1, Math.round(Number(val) || 1)) * UNITS[unit][1]; }
  return [lbl("Esperar"), h("div", { class: "rw" }, [
    inp(val, function (v) { val = v; set(); }, { type: "number", min: 1 }),
    pick(unit, { s: "segundos", m: "minutos", h: "horas", d: "dias" }, function (v) { unit = v; set(); })
  ]), h("p", { class: "hint", text: "Depois o fluxo segue pelo Próximo passo. É cancelada se a pessoa escrever nesse meio tempo (a conversa andou), e nada é enviado fora da janela de 24h do Instagram." })];
}
function conditionForm(n) {
  var d = n.data, out = [lbl("Ir para Sim quando"), pick(d.match, { all: "Todas forem verdadeiras", any: "Qualquer uma for verdadeira" }, function (v) { d.match = v; }), tagList()];
  d.rules.forEach(function (r, i) {
    var row = [pick(r.field, FIELDS, function (v) { r.field = v; r.value = ""; }), pick(r.op, { is: "é / sim", not: "não é / não" }, function (v) { r.op = v; })];
    var val = r.field === "stage" ? pick(r.value || "", Object.assign({ "": "Escolha uma etapa" }, stageOpts()), function (v) { r.value = v; })
      : r.field === "tag" ? inp(r.value, function (v) { r.value = v; }, { list: "fe-tags", placeholder: "etiqueta" })
      : r.field === "keyword" ? inp(r.value, function (v) { r.value = v; }, { placeholder: "preço, valor" }) : null;
    out.push(h("div", { class: "grp" }, [h("div", { class: "rw" }, row.concat([xBtn(function () { d.rules.splice(i, 1); })])), val, r.field === "follows" ? h("p", { class: "hint", text: "Consulta o Instagram na hora. Só se sabe depois que a pessoa mandou DM ou tocou em algo, então uma execução por comentário conta como não." }) : null]));
  });
  out.push(more("+ Adicionar condição", function () { d.rules.push({ field: "tag", op: "is", value: "" }); }, d.rules.length >= 10));
  return out;
}
function actionForm(n) {
  var d = n.data, out = [tagList()];
  d.actions.forEach(function (a, i) {
    var val = a.type === "add_tag" || a.type === "remove_tag" ? inp(a.value, function (v) { a.value = v; }, { list: "fe-tags", placeholder: "etiqueta" })
      : a.type === "set_stage" ? pick(a.value || "", Object.assign({ "": "Escolha uma etapa" }, stageOpts()), function (v) { a.value = v; })
      : a.type === "start_automation" ? pick(a.value || "", autoOpts(), function (v) { a.value = v; }) : null;
    out.push(h("div", { class: "grp" }, [h("div", { class: "rw" }, [pick(a.type, ACTS, function (v) { a.type = v; a.value = ""; }), xBtn(function () { d.actions.splice(i, 1); })]), val]));
  });
  out.push(more("+ Adicionar ação", function () { d.actions.push({ type: "add_tag", value: "" }); }, d.actions.length >= 10));
  out.push(h("p", { class: "hint", text: "Passar para a IA encerra o fluxo: ela responde a próxima mensagem (e é religada para a pessoa se estava pausada)." }));
  return out;
}
function randomizerForm(n) {
  var d = n.data, out = [];
  var tot = d.variants.reduce(function (s, v) { return s + (Number(v.weight) || 0); }, 0);
  d.variants.forEach(function (v, i) {
    out.push(h("div", { class: "rw" }, [inp(v.label, function (x) { v.label = x; }, { maxlength: 30 }), inp(v.weight, function (x) { v.weight = Math.max(0, Math.min(100, Math.round(Number(x) || 0))); }, { type: "number", min: 0, max: 100 }), d.variants.length > 2 ? xBtn(function () { d.variants.splice(i, 1); }) : null]));
  });
  out.push(h("p", { class: "hint", text: "Pesos sobre um total de " + tot + ". Cada variante tem seu próprio conector." }));
  out.push(more("+ Adicionar variante", function () { d.variants.push({ id: rid("v"), label: String.fromCharCode(65 + d.variants.length), weight: 50 }); }, d.variants.length >= 6));
  return out;
}
function renderPanel() {
  var n = sel && node(sel);
  panel.hidden = !n;
  panel.innerHTML = "";
  if (!n) return;
  var k = n.kind === "trigger" ? { t: "Quando…", ic: "bolt" } : KINDS[n.kind];
  var body = n.kind === "trigger" ? triggerForm() : n.kind === "message" ? messageForm(n) : n.kind === "delay" ? delayForm(n) : n.kind === "condition" ? conditionForm(n) : n.kind === "action" ? actionForm(n) : randomizerForm(n);
  add(panel, [
    h("div", { class: "ph" }, [h("span", { class: "ic", icon: k.ic }), k.t, h("button", { class: "x", title: "Fechar", "aria-label": "Fechar", onclick: function () { select(null); } }, "×")]),
    h("div", { class: "pb" }, body),
    !RO && n.kind === "trigger" && allTrigs().length > 1 ? h("div", { class: "foot" }, [h("span"), h("button", { class: "dz", onclick: removeTrigger }, "Excluir gatilho")]) : null,
    RO || n.kind === "trigger" ? null : h("div", { class: "foot" }, [
      h("button", { class: "ghost", onclick: function () { duplicate(n.id); } }, "Duplicar"),
      h("button", { class: "dz", onclick: function () { removeNode(n.id); } }, "Excluir passo")
    ])
  ]);
}

// ---------- changes, undo, autosave, publish ----------
function changed(structural) {
  if (RO) return;
  if (structural) { prune(); renderNodes(); renderPanel(); } else renderNodes();
  problems = [];
  renderProblems();
  clearTimeout(snapT);
  snapT = setTimeout(snapshot, structural ? 0 : 600);
  dirty = true;
  queueSave();
}
function snapshot() {
  var now = JSON.stringify(G);
  if (now === lastSnap) return;
  undoStack.push(lastSnap);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
  lastSnap = now;
}
function restore(json) { G = JSON.parse(json); lastSnap = json; if (sel && !node(sel)) sel = null; selEdge = null; renderNodes(); renderPanel(); dirty = true; queueSave(); }
function undo() { clearTimeout(snapT); snapshot(); if (!undoStack.length) return; redoStack.push(lastSnap); restore(undoStack.pop()); }
function redo() { if (!redoStack.length) return; undoStack.push(lastSnap); restore(redoStack.pop()); }
function queueSave() { clearTimeout(saveT); saveT = setTimeout(save, 800); if (saveState !== "saving") { saveState = "pending"; renderTop(); } }
function api(path, body) {
  return fetch("/admin/flows/" + B.id + "/" + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body || {}) })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.httpOk = r.ok; return j; }); });
}
function save() {
  if (saving) { queueSave(); return Promise.resolve(); }
  saving = true;
  saveState = "saving";
  renderTop();
  return api("draft", { graph: G }).then(function (j) {
    saving = false;
    saveState = j.httpOk ? "saved" : "error";
    if (!j.httpOk) saveT = setTimeout(save, 4000);
    renderTop();
  }, function () { saving = false; saveState = "error"; saveT = setTimeout(save, 4000); renderTop(); });
}
function publish() {
  clearTimeout(saveT);
  api("publish", { graph: G }).then(function (j) {
    if (!j.httpOk) { problems = j.problems || ["A publicação falhou. Tente de novo."]; renderProblems(); return; }
    status = "live"; dirty = false; saveState = "saved"; problems = [];
    showPublished();
  });
}
function discard() {
  if (!confirm("Descartar as alterações não publicadas e voltar para a versão no ar?")) return;
  clearTimeout(saveT);
  api("discard").then(function () { location.reload(); });
}
function toggleLive() { api("toggle").then(function (j) { if (j.status) { status = j.status; renderTop(); } }); }
function postForm(action) { var f = h("form", { method: "post", action: action }); document.body.appendChild(f); f.submit(); }
window.addEventListener("beforeunload", function (e) { if (saveState === "pending" || saveState === "saving") { save(); e.preventDefault(); } });

renderTop();
renderChrome();
renderNodes();
requestAnimationFrame(function () { fit(); draw(); });
window.addEventListener("resize", function () { draw(); });
})();`;
