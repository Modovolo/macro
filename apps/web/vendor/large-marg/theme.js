export const theme = `
article .tool-activity {display:flex;align-items:flex-start;gap:8px;padding:8px 10px;margin:6px 0;
  background:var(--panel);border:1px solid var(--line);border-radius:8px;white-space:normal;text-align:left;color:var(--accent)}
article .tool-activity.failed {color:var(--marg-error,#ff998f)}
article .tool-activity svg {width:16px;height:16px;flex:none;color:inherit;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round}
.tool-activity span {min-width:0;display:flex;align-items:baseline;gap:2px 9px;flex-wrap:wrap}
.tool-activity strong {font:600 11px/16px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase}
article .tool-activity small {margin:0;color:var(--ink);font:13px/18px system-ui,sans-serif;overflow-wrap:anywhere}
article .model-footer {margin-top:10px;color:var(--muted);font:11px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}
:host {
  position:relative; display:block; height:100%; min-height:0; container-type:inline-size;
  font:14px/1.55 system-ui,sans-serif; color-scheme:dark;
  --bg:var(--marg-bg,#121622); --panel:var(--marg-panel,#1c2232);
  --ink:var(--marg-text,#edf2ff); --muted:var(--marg-muted,#abb6ce);
  --accent:var(--marg-accent,#72eed0); --line:color-mix(in srgb,var(--ink) 14%,transparent);
}
* {box-sizing:border-box}
section {height:100%;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);
  border:1px solid var(--line);border-radius:var(--marg-radius,16px);overflow:hidden}
header,footer,form {display:flex;gap:10px;align-items:center}
[hidden],.toolbar:empty {display:none}
.toolbar {display:flex;gap:6px;padding:8px;flex-wrap:wrap}
.toolbar select {max-width:100%;color:var(--ink);background:var(--panel);padding:6px}
article img {max-width:100%;height:auto}
header {padding:16px;border-bottom:1px solid var(--line)}
svg {width:34px;color:var(--accent);flex:none}
h2 {font-size:15px;line-height:1.3;margin:0;overflow-wrap:anywhere}
header div {flex:1;min-width:0}
small {display:block;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
button,textarea {font:inherit;color:inherit}
button {cursor:pointer;background:transparent;border:1px solid var(--line);border-radius:9px;padding:7px 11px;font-weight:600;font-size:13px}
button:hover {border-color:var(--accent)}
:focus-visible {outline:2px solid var(--accent);outline-offset:2px}
main {flex:1;overflow:auto;overscroll-behavior:contain;padding:18px;scrollbar-width:thin}
article {overflow-wrap:anywhere;margin-bottom:20px}
article > div {white-space:pre-wrap}
article b,output {color:var(--accent);font:600 11px/2 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.07em}
.user {width:fit-content;max-width:90%;margin-left:auto;background:var(--panel);border-radius:14px 14px 3px 14px;padding:8px 14px 12px}
.user b {color:var(--muted)}
aside {display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:10% 0 0}
h3 {font-size:21px;margin:0 0 10px}
aside button {text-align:left;font-weight:500}
aside button::before {content:"↗";color:var(--accent);margin-right:10px}
form {margin:0 14px 8px;padding:10px;background:var(--panel);border:1px solid var(--line);border-radius:13px;align-items:flex-end}
form:focus-within {border-color:var(--accent)}
textarea {flex:1;min-width:0;resize:none;border:none;outline:none!important;background:transparent;padding:6px;max-height:145px;field-sizing:content}
textarea::placeholder {color:var(--muted)}
form button {background:var(--accent);color:#101624;padding:9px 14px}
footer {margin:0 18px 12px;justify-content:space-between}
output {text-transform:none;letter-spacing:0;overflow-wrap:anywhere}
[role=alert] {color:var(--marg-error,#ffac99);margin:0 18px 10px;overflow-wrap:anywhere}
[role=alert]:empty {display:none}
@container (max-width:330px) {footer small,header svg{display:none} header{padding:10px} main{padding:12px}}

.markdown {white-space:normal;overflow-wrap:anywhere;overflow-x:auto}
.markdown :is(p,ul,ol,blockquote,pre,table) {margin:6px 0 12px}
.markdown :is(h1,h2,h3,h4,h5,h6) {margin:14px 0 6px;font-size:1em;line-height:1.35}
.markdown h1 {font-size:1.3em}
.markdown h2 {font-size:1.16em}
.markdown :is(ul,ol) {padding-inline-start:1.5em}
.markdown li + li {margin-top:4px}
.markdown hr {border:0;border-top:1px solid var(--line);margin:14px 0}
.markdown blockquote {padding-left:12px;border-left:3px solid var(--accent);color:var(--muted)}
.markdown a,.keyword {color:var(--accent)}
.markdown table {border-collapse:collapse;display:block;overflow:auto}
.markdown :is(th,td) {border:1px solid var(--line);padding:6px 10px}
.markdown th,.card,.codebar {background:var(--panel)}
pre,code {font:13px/1.6 ui-monospace,monospace;background:#101421;color:#e6eefc;border-radius:5px;padding:2px 4px}
pre {overflow:auto;max-height:22rem;padding:12px;white-space:pre;overflow-wrap:normal;tab-size:4}
.markdown pre {margin-top:0;border-radius:0 0 8px 8px}
pre code {padding:0}
.codebar,.choices {display:flex;align-items:center;gap:8px}
.codebar {justify-content:space-between;border-radius:8px 8px 0 0;padding:6px 10px}
.copy {font-size:11px;padding:3px 8px;color:var(--muted)}
.comment {color:#a3b0c6}.string {color:#b7e89b}.literal {color:#ffc587}
pre .keyword {color:#c6a7ff}
.card {margin-top:10px;padding:14px;border:1px solid var(--line);border-radius:10px;white-space:normal}
.card p {margin:6px 0}
.response,.approval {overflow-wrap:anywhere;border-inline-start:3px solid var(--accent)}
.approval strong,.approval small {display:block;margin:4px 0}
.approval p,.approval small {white-space:pre-wrap;text-transform:none;letter-spacing:normal}
.response .choices,.approval .choices {margin-top:12px;flex-wrap:wrap;justify-content:flex-end}
.response button {white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}
.response small {text-transform:none;letter-spacing:normal}
.response button:last-child,.approval button:last-child {background:var(--accent);color:#101624}
section:has(.game) > :not(header,.game) {display:none}
.game {display:flex;flex:1;min-height:0;flex-direction:column;gap:8px;padding:10px;background:#0c1231;color:white}
.game > div {display:flex;gap:8px;align-items:center}
.game strong {margin-right:auto;color:#78f6dc}
.game button {border-color:#566193;color:white;touch-action:none;user-select:none}
.game button:disabled {opacity:.45}
.game canvas {display:block;width:100%;flex:1;min-height:0;object-fit:contain;image-rendering:pixelated;outline-offset:0}
.game .pad button {flex:1;background:#293667;min-height:42px;font-size:18px;color:#78f6dc}
.game .pad button:active {transform:translateY(2px)}
.game small {text-align:center;color:#bbcaed;font-size:11px}
.resize {position:absolute;left:0;top:0;height:100%;width:9px;cursor:ew-resize;touch-action:none}
.resize:hover {background:var(--line)}
:host([data-collapsed]) {height:auto;container-type:normal}
:host([data-collapsed]) section > :not(header),:host([data-collapsed]) header > :not(.toggle) {display:none}
:host([data-collapsed]) [hidden],.toolbar:empty {display:none}
.toolbar {display:flex;gap:6px;padding:8px;flex-wrap:wrap}
.toolbar select {max-width:100%;color:var(--ink);background:var(--panel);padding:6px}
article img {max-width:100%;height:auto}
header {padding:4px;border:0}
`;
