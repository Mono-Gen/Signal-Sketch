// マニュアル(docs/manual_*.md)を、図入りの1ファイルHTMLに変換する。
// 依存パッケージは使わない。使い方: node scripts/build_manual.mjs
// MDの中の <!-- fig:名前 --> を docs/figures/<名前>.<言語>.html の内容に置き換える。
// (GitHub上のMD表示では、この行は見えない)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs");

const LANGS = {
  ja: { src: "manual_JP.md", out: "manual_JP.html", html: "ja", toc: "目次", other: ["manual_EN.html", "English"] },
  en: { src: "manual_EN.md", out: "manual_EN.html", html: "en", toc: "Contents", other: ["manual_JP.html", "日本語"] },
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// 行内: `code` → **太字** → [リンク](url) の順に変換する。コードの中身は他の変換から守る。
function inline(text) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
    const safe = /^(https?:|#|[\w./-]+$)/.test(u) ? u : "#";
    return `<a href="${safe}">${t}</a>`;
  });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}

const slug = (n) => `s${n}`;

function convert(lang) {
  const cfg = LANGS[lang];
  const lines = readFileSync(join(docs, cfg.src), "utf8").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const nav = [];
  let title = "";
  let n = 0;
  let i = 0;

  // 箇条書きを、字下げ(2桁=1段)の入れ子で組み立てる
  function list() {
    const re = /^(\s*)(-|\d+\.)\s+(.*)$/;
    const items = [];
    while (i < lines.length && re.test(lines[i])) {
      const [, ind, mark, body] = lines[i].match(re);
      items.push({ depth: Math.floor(ind.length / 2), ordered: mark !== "-", body });
      i++;
    }
    let html = "";
    const stack = [];
    for (const it of items) {
      while (stack.length > it.depth + 1) html += `</li></${stack.pop()}>`;
      if (stack.length === it.depth + 1) html += "</li>";
      while (stack.length < it.depth + 1) {
        const tag = it.ordered ? "ol" : "ul";
        stack.push(tag);
        html += `<${tag}${tag === "ol" && stack.length === 1 ? ' class="steps"' : ""}>`;
      }
      html += `<li>${inline(it.body)}`;
    }
    while (stack.length) html += `</li></${stack.pop()}>`;
    return html;
  }

  function table() {
    const rows = [];
    while (i < lines.length && lines[i].startsWith("|")) {
      rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      i++;
    }
    const [head, , ...body] = rows;
    const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${inline(c)}</${tag}>`).join("")}</tr>`;
    return `<div class="tbl"><table><thead>${tr(head, "th")}</thead><tbody>${body.map((r) => tr(r, "td")).join("")}</tbody></table></div>`;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") { i++; continue; }
    let m;
    if ((m = line.match(/^<!--\s*fig:([\w-]+)\s*-->$/))) {
      const f = join(docs, "figures", `${m[1]}.${lang}.html`);
      if (!existsSync(f)) throw new Error(`図が見つかりません: ${f}`);
      out.push(readFileSync(f, "utf8").trim());
      i++;
    } else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      const level = m[1].length;
      i++;
      if (level === 1) { title = m[2]; out.push(`<h1>${inline(m[2])}</h1>`); continue; }
      n++;
      nav.push({ level, id: slug(n), text: m[2] });
      out.push(`<h${level} id="${slug(n)}">${inline(m[2])}</h${level}>`);
    } else if (line.startsWith("|")) {
      out.push(table());
    } else if (/^\s*(-|\d+\.)\s+/.test(line)) {
      out.push(list());
    } else {
      // 段落(次の空行・見出し・表・箇条書き・図コメントまで)
      const buf = [];
      while (i < lines.length && lines[i].trim() !== "" && !/^(#{1,3}\s|\||\s*(-|\d+\.)\s|<!--)/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (buf.length === 0) { buf.push(lines[i]); i++; }
      out.push(`<p>${inline(buf.join(" "))}</p>`);
    }
  }

  const navHtml = nav
    .map((x) => `<a class="l${x.level}" href="#${x.id}">${inline(x.text)}</a>`)
    .join("\n");
  return TEMPLATE
    .replaceAll("{{lang}}", cfg.html)
    .replaceAll("{{title}}", esc(title))
    .replaceAll("{{toc}}", cfg.toc)
    .replaceAll("{{nav}}", navHtml)
    .replaceAll("{{otherHref}}", cfg.other[0])
    .replaceAll("{{otherLabel}}", cfg.other[1])
    .replaceAll("{{body}}", out.join("\n"));
}

const TEMPLATE = `<!DOCTYPE html>
<html lang="{{lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>{{title}}</title>
<style>
  :root {
    --bg: #ffffff; --fg: #1f2933; --muted: #5f6c7b; --line: #d5dbe3;
    --panel: #f3f6fa; --accent: #1f6feb; --ok: #1a8f4c; --warn: #b7791f;
    --dev-fill: #ffffff; --dev-stroke: #2b3440; --lan: #1a9a4f; --hdmi: #6b8fd6; --audio: #f06a9b;
    color-scheme: light dark;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #14181d; --fg: #e6eaef; --muted: #9aa6b4; --line: #333c47;
      --panel: #1d232b; --accent: #5aa0ff; --ok: #4cc380; --warn: #e0a84a;
      --dev-fill: #1d232b; --dev-stroke: #aeb8c4; --lan: #3ccf7a; --hdmi: #8fb0ee; --audio: #ff8fb8;
    }
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 12px; }
  body { margin: 0; background: var(--bg); color: var(--fg);
    font: 16px/1.8 "Yu Gothic UI", "Meiryo", system-ui, sans-serif; }
  .layout { display: grid; grid-template-columns: 250px minmax(0, 1fr); max-width: 1160px; margin: 0 auto; }
  nav { position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto;
    padding: 20px 12px; border-right: 1px solid var(--line); font-size: 14px; }
  nav b { display: block; margin: 0 8px 8px; }
  nav a { display: block; padding: 3px 8px; color: var(--muted); text-decoration: none; border-radius: 6px; line-height: 1.5; }
  nav a.l2 { margin-top: 6px; color: var(--fg); }
  nav a.l3 { padding-left: 22px; font-size: 13px; }
  nav a:hover { background: var(--panel); color: var(--fg); }
  nav .lang { margin: 16px 8px 0; padding-top: 12px; border-top: 1px solid var(--line); }
  nav .lang a { display: inline; padding: 0; color: var(--accent); }
  main { padding: 24px 32px 80px; min-width: 0; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  h2 { font-size: 22px; margin: 48px 0 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  h3 { font-size: 17px; margin: 28px 0 8px; }
  code { font-family: Consolas, monospace; font-size: .9em; background: var(--panel);
    border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; word-break: break-word; }
  a { color: var(--accent); }
  figure { margin: 16px 0 24px; padding: 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
  figure svg { display: block; width: 100%; height: auto; }
  figcaption { margin-top: 8px; font-size: 14px; color: var(--muted); }
  .tbl { overflow-x: auto; margin: 12px 0; }
  table { border-collapse: collapse; width: 100%; font-size: 15px; }
  th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: var(--panel); }
  ul, ol { padding-left: 1.6em; }
  li { margin: 4px 0; }
  ol.steps { counter-reset: s; list-style: none; padding: 0; }
  ol.steps > li { counter-increment: s; position: relative; padding-left: 40px; margin: 10px 0; }
  ol.steps > li::before { content: counter(s); position: absolute; left: 0; top: 4px; width: 26px; height: 26px;
    border-radius: 50%; background: var(--accent); color: #fff; font-weight: 700; font-size: 14px;
    text-align: center; line-height: 26px; }
  svg text { font-family: "Yu Gothic UI", "Meiryo", system-ui, sans-serif; fill: var(--fg); }
  svg .dev { fill: var(--dev-fill); stroke: var(--dev-stroke); stroke-width: 1.5; }
  svg .area { fill: var(--bg); stroke: var(--line); stroke-width: 1.5; }
  svg .small { font-size: 12.5px; fill: var(--muted); }
  svg .tag { font-size: 13px; font-weight: 700; fill: #fff; }
  svg .badge { fill: var(--accent); }
  @media (max-width: 800px) {
    .layout { grid-template-columns: 1fr; }
    nav { position: static; height: auto; max-height: 40vh; border-right: 0; border-bottom: 1px solid var(--line); }
    main { padding: 16px; }
  }
  @media print { nav { display: none; } .layout { display: block; } h2 { break-after: avoid; } figure { break-inside: avoid; } }
</style>
</head>
<body>
<div class="layout">
<nav>
<b>{{toc}}</b>
{{nav}}
<div class="lang"><a href="{{otherHref}}">{{otherLabel}}</a></div>
</nav>
<main>
{{body}}
</main>
</div>
</body>
</html>
`;

for (const lang of Object.keys(LANGS)) {
  writeFileSync(join(docs, LANGS[lang].out), convert(lang), "utf8");
  console.log(`docs/${LANGS[lang].out} を書き出しました`);
}
