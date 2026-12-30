// 天秤の書（PWA版）の最低限の検査。Claude を使わず CI（.github/workflows/check.yml）で回す。
// 1. index.html の中の <script> と sw.js の文法  2. manifest.webmanifest が JSON として読めるか
// 3. sw.js の SHELL（オフライン用に先に取るファイル）が全部あるか・版が index.html と sw.js でそろっているか
// 4. アイコンの PNG の大きさが manifest の sizes どおりか
// 5. ブラウザで開いて、JS のエラーが出ないか・画面に何か描かれるか・hidden の枠が隠れるか・残り時間の幅が動かないか（--browser のときだけ）
// 6. index.html（と jobun.json）から作り直して、index.html・jobun.json・sw.js・manifest が今のものと同じか（--rebuild のときだけ）。
//    違えば、生成物を手で直したか、tools/build_pwa.mjs を直したのに作り直していない。
// 使い方: node tools/check.mjs [--browser] [--rebuild]
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";

let bad = 0;
const ng = (m) => { bad++; console.log("NG " + m); console.log("::error::" + m); };
const ok = (m) => console.log("OK " + m);

// 1. 文法
const html = readFileSync("index.html", "utf8");
const dir = mkdtempSync(join(tmpdir(), "tenbin-"));
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)];
scripts.forEach((m, i) => {
  const isModule = /type=["']module["']/.test(m[1]);
  if (/type=["'](?!module|text\/javascript)/.test(m[1])) return; // JSON などは対象外
  const f = join(dir, `script${i}.${isModule ? "mjs" : "js"}`);
  writeFileSync(f, m[2]);
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); ok(`index.html の <script> ${i + 1} 番目の文法`); }
  catch (e) { ng(`index.html の <script> ${i + 1} 番目に文法の誤り: ${String(e.stderr).split("\n").slice(0, 5).join(" ")}`); }
});
// 1b. main にある関数が消えていないか（2026-11-05：古い Artifact を土台に作り直して、PR #87 の agChat「ふだんのClaudeで添削」が消えかけた）
// 生成物は本体（Artifact）からまるごと作るので、土台が古いと main の機能が黙って消える。わざと消すときは tools/removed-ok.txt に名前を1行ずつ書く
{
  const names = (h) => new Set([...h.matchAll(/^(?:async\s+)?function\s+([\w$]+)\s*\(|^(?:const|let)\s+([\w$]+)\s*=/gm)].map((m) => m[1] || m[2]));
  let base = null;
  // 手元に origin/main があればそれを使う（fetch --depth=1 は手元の履歴を浅くしてしまうので、CI など無いときだけ）
  const show = (ref) => execFileSync("git", ["show", `${ref}:index.html`], { stdio: "pipe", maxBuffer: 64 << 20 }).toString();
  try { base = show("origin/main"); } catch {
    try { execFileSync("git", ["fetch", "-q", "--depth=1", "origin", "main"], { stdio: "pipe" }); base = show("FETCH_HEAD"); } catch { base = null; }
  }
  if (!base) ok("main の index.html が取れないので、消えた関数は確かめない");
  else {
    const allow = new Set(existsSync("tools/removed-ok.txt") ? readFileSync("tools/removed-ok.txt", "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : []);
    const now = names(html), gone = [...names(base)].filter((n) => !now.has(n) && !allow.has(n));
    if (gone.length) ng(`main にある関数が index.html から消えている: ${gone.slice(0, 15).join(", ")}。最新の本体（Artifact・共有フォルダ）から作り直したか確かめる。わざと消したなら tools/removed-ok.txt に書く`);
    else ok("main にある関数は index.html に全部ある");
  }
}
try { execFileSync(process.execPath, ["--check", "sw.js"], { stdio: "pipe" }); ok("sw.js の文法"); }
catch (e) { ng("sw.js に文法の誤り: " + String(e.stderr).split("\n")[0]); }

// 2. manifest
let mf = null;
try {
  mf = JSON.parse(readFileSync("manifest.webmanifest", "utf8"));
  for (const ic of mf.icons || []) readFileSync(ic.src.replace(/^\.?\//, ""));
  if (!(mf.icons || []).length) throw new Error("icons が無い");
  ok("manifest.webmanifest とアイコン");
} catch (e) { ng("manifest.webmanifest かアイコンが読めない: " + e.message); }

// 3. SHELL と版
const sw = readFileSync("sw.js", "utf8");
const shell = sw.match(/const SHELL = (\[[^\]]*\]);/);
if (!shell) ng("sw.js に SHELL が見つからない");
else {
  const missing = JSON.parse(shell[1]).filter((u) => u !== "./" && !existsSync(u.replace(/^\.?\//, "")));
  if (missing.length) ng("sw.js の SHELL にあるのにファイルが無い: " + missing.join(", "));
  else ok("sw.js の SHELL のファイルが全部ある");
}
const swVer = (sw.match(/const VER = "(\d{12})";/) || [])[1];
const htmlVer = (html.match(/window\.TENBIN_VER = "(\d{12})"/) || [])[1];
if (!swVer || swVer !== htmlVer) ng(`版がそろっていない（index.html: ${htmlVer}・sw.js: ${swVer}）`);
else ok("版が index.html と sw.js でそろっている（" + swVer + "）");

// 3b. 応援（Ko-fi）は下のただのリンク（2026-10-31 satouさんが Ko-fi に決めた。外のスクリプトは読まない）
const kofi = (html.match(/<a id="kofi" href="https:\/\/ko-fi\.com\/satouaaaaa"[^>]*>/) || [""])[0];
if (!((kofi.match(/\brel="([^"]*)"/) || [])[1] || "").split(/\s+/).includes("noopener")) ng("下に Ko-fi の応援リンク（noopener つき）が無い");
else if (/<script\b[^>]*\bsrc\s*=/i.test(html) || /createElement\(\s*["'`]script/i.test(html) || /\bimport\(\s*["'`](https?:)?\/\//i.test(html)) ng("index.html が外のスクリプトを読んでいる（script src・createElement(\"script\")・外への import()）");
else ok("下に Ko-fi の応援リンクがある（ただのリンク）");
// 3c. 節目のお願い（#tenbin-kofi）も、ただのリンク（noopener つき）で、「もう出さない」があること
const kofiGo = (html.match(/<a id="tenbin-kofi-go" href="https:\/\/ko-fi\.com\/satouaaaaa"[^>]*>/) || [""])[0];
if (!/\brel="[^"]*\bnoopener\b/.test(kofiGo) || !html.includes('id="tenbin-kofi-never"')) ng("節目の応援のお願いに、noopener つきのリンクか「もう出さない」が無い");
else ok("節目の応援のお願いは、ただのリンクで「もう出さない」がある");
// 3d. 「このアプリについて」（免責・非公式・データの扱い）が外側にあること。宣伝・公開の前提なので、消えたら落とす
const about = (html.match(/<details id="tenbin-about"[\s\S]*?<\/details>/) || [""])[0];
const need = ["法律相談ではありません", "非公式", "正確さは保証できない", "過去問の文章は使っていません", "e-Gov 法令検索", "Google Fonts", "Anthropic"];
const miss = need.filter((w) => !about.includes(w));
if (miss.length) ng("「このアプリについて」が無いか、次の言葉が抜けている: " + miss.join("・"));
else ok("「このアプリについて」（免責・非公式・データの扱い）がある");
// 3d1. AI添削の送り先の説明は、外側の「このアプリについて」にも Cloudflare（無料のAI）を書く。
// プライバシー欄は Cloudflare と書いていたのに外側は Anthropic だけで食い違っていた（2026-12-28）。無料のAIの送り先が変わったらここも直す
if (/tenbin-aigrade|AG_FREE_URL/.test(html) && !about.includes("Cloudflare")) ng("無料のAI添削（Cloudflare）を使っているのに、「このアプリについて」に送り先の Cloudflare が書かれていない");
else ok("AI添削の送り先（Cloudflare）が「このアプリについて」にもある");
// 3d2. アプリ本体の「このアプリについて」の画面の「ご利用の前に」（もとの部品は目次の details.others の中）にも免責の5行があること。
// 古い版の本体から作り直すと、ここだけ「このプロトタイプについて」に戻って抜けた（2026-11-04 #69）。外側（3d）だけでは気づけない
const inner = (html.match(/<details class="win">\s*<summary>このアプリについて（ご利用の前に）<\/summary>[\s\S]*?<\/details>/) || [""])[0];
const needIn = ["法律相談ではありません", "実施団体とは関係のない", "誤りや", "e-Gov 法令検索", "著作権は作者にあります"];
const missIn = needIn.filter((w) => !inner.includes(w));
if (missIn.length) ng("アプリ本体の「その他」の「このアプリについて（ご利用の前に）」が無いか、次の言葉が抜けている: " + missIn.join("・") + "（古い版の本体から作り直していないか確かめる）");
else ok("アプリ本体の「その他」にも「このアプリについて（ご利用の前に）」の5行がある");
// 3g. 全ゲームの共通部品 game-core（shared-workflows の template/core/core.js）が入り、下に「感想・質問を送る」「共有」があること。
// 天秤の書は repos.txt で app になっていて、共通部品の配布とゲーム一覧から外れていた（2026-11-29 shared-workflows incidents/2026-11-29-tenbin-outside-game-parts.md）
const foot = (html.match(/<p id="tenbin-foot"[\s\S]*?<\/p>/) || [""])[0];
if (!/<!-- core:begin[\s\S]*window\.Core = \{[\s\S]*?<!-- core:end -->/.test(html)) ng("共通部品 game-core の写しが無いか空（shared-workflows で node scripts/sync-template.mjs --only=index.html <tenbin のフォルダ> を回して写す）");
else if (!/<a href="#" data-feedback="fun"[^>]*>感想・質問を送る<\/a>/.test(foot) || !/<a href="#" data-share\b[^>]*>共有<\/a>/.test(foot)) ng("下に「感想・質問を送る」（data-feedback）か「共有」（data-share）が無い（全ゲーム共通の入口）");
else ok("共通部品 game-core があり、下に「感想・質問を送る」「共有」がある");
// 3e. 外枠は一つだけ。Artifact の写しの外枠ごと入れると、二つ目の <!doctype> や </body></html> が中に入る
const docs = (html.match(/<!doctype/gi) || []).length, ends = (html.match(/<\/body>/gi) || []).length;
if (docs !== 1 || ends > 1) ng(`index.html に <!doctype> が ${docs} 個、</body> が ${ends} 個ある（Artifact の写しの外枠が中に入っている）`);
else ok("index.html の外枠は一つだけ");

// 3f. 条文の本文は jobun.json に分け、index.html を軽くしておく（2026-11-09：7.2MB になり、最初の画面まで約10秒・Lighthouse の速さが下限の近くまで落ちた）。
// 本体が育って上限を超えたら、ほかの大きなデータも build_pwa.mjs で分ける（上限を上げてごまかさない）
{
  const MAX = 5_000_000, size = Buffer.byteLength(html);
  if (/^const GY_JOBUN = \{\s*"/m.test(html)) ng("index.html に条文の本文（GY_JOBUN）がそのまま入っている。tools/build_pwa.mjs で作り直す");
  else if (size > MAX) ng(`index.html が ${(size / 1e6).toFixed(2)}MB（上限 ${MAX / 1e6}MB）。最初の画面が遅くなるので、大きなデータを build_pwa.mjs で別のファイルに分ける`);
  else ok(`index.html は ${(size / 1e6).toFixed(2)}MB（上限 ${MAX / 1e6}MB）で、条文の本文は jobun.json に分けてある`);
  try { const [a, b] = JSON.parse(readFileSync("jobun.json", "utf8")); const all = { ...a, ...b }, n = Object.keys(all).length;
    // 条ごとに、名前（n）と、空でない文の行が1つ以上ある項（p）がそろっていること
    const empty = Object.entries(all).filter(([, v]) => !v || typeof v.n !== "string" || !v.n.trim() || !Array.isArray(v.p) || !v.p.length
      || v.p.some((q) => !Array.isArray(q) || !q.length || q.some((l) => typeof l !== "string" || !l.trim()))).map(([k]) => k);
    if (n < 1000) ng(`jobun.json の条文が ${n} 条しかない`);
    else if (empty.length) ng(`jobun.json に本文が空か形のちがう条文がある: ${empty.slice(0, 10).join("、")}`);
    else ok(`jobun.json に条文が ${n} 条あり、どれも本文がある`); }
  catch (e) { ng("jobun.json が読めない: " + e.message); }
}

// 3g2. 肢別○×：もとの問題から肢を取り出す部分は tools/ox-core.mjs の写し（有料側 tenbin-paid も同じ規則で肢を作る。食い違うと無料と有料で正誤が変わる）
{
  const region = (t) => (t.match(/\/\/ ox-core:begin\n([\s\S]*?)\/\/ ox-core:end/) || [])[1];
  const core = readFileSync("tools/ox-core.mjs", "utf8"), a = region(core), b = region(html);
  if (!a || !b) ng("肢別○×: ox-core:begin〜end が tools/ox-core.mjs か index.html に無い");
  else if (a !== b) ng("肢別○×: index.html の ox-core が tools/ox-core.mjs と違う（直すときは両方そろえる）");
  else ok("肢別○×: index.html の ox-core が tools/ox-core.mjs と同じ");
}
// 4. アイコンの大きさ（PNG の先頭 IHDR から幅と高さを読む）
const pngSize = (f) => {
  const b = readFileSync(f);
  if (b.readUInt32BE(0) !== 0x89504e47 || b.toString("ascii", 12, 16) !== "IHDR") throw new Error(f + " が PNG でない");
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};
const wantSizes = [...(mf?.icons || []).map((ic) => [ic.src.replace(/^\.?\//, ""), ic.sizes]), ["apple-touch-icon.png", "180x180"]];
for (const [f, want] of wantSizes) {
  try { const got = pngSize(f); if (got === want) ok(`${f} の大きさ ${got}`); else ng(`${f} の大きさが ${got}（${want} のはず）`); }
  catch (e) { ng(`${f} の大きさを読めない: ${e.message}`); }
}

// 4b. 送る量の上限（性能の予算。web.dev/articles/performance-budgets-101）。アプリ本体は1つの HTML で、全部届くまで最初の画面が出ない。
// 11/2 の 2.8MB（圧縮 0.65MB）が 11/9 に 7.2MB（圧縮 1.67MB）になり、週1の Lighthouse で最初の画面まで 10 秒になった（2026-11-09）。
// 上限を超える PR は、条文の本文など最初に要らないものを後から読む形にしてから入れる。
{
  const { gzipSync } = await import("zlib");
  const gz = gzipSync(readFileSync("index.html")).length, LIMIT = 2_000_000;
  if (gz > LIMIT) ng(`index.html が大きすぎる（圧縮して ${(gz / 1e6).toFixed(2)}MB、上限 ${LIMIT / 1e6}MB）。最初に要らないデータを別のファイルにして後から読む`);
  else ok(`index.html の送る量 圧縮して ${(gz / 1e6).toFixed(2)}MB（上限 ${LIMIT / 1e6}MB）`);
}

// 5. ブラウザで開く
if (process.argv.includes("--browser")) {
  const { chromium } = await import("playwright");
  const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };
  const server = createServer((req, res) => {
    let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^[/\\]+/, "") || "index.html";
    if (p.includes("..")) { res.writeHead(403).end(); return; }
    try { const b = readFileSync(p); res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" }).end(b); }
    catch { res.writeHead(404).end(); }
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errors = [];
  for (const vp of [{ name: "スマホ", width: 390, height: 844 }, { name: "PC", width: 1280, height: 800 }]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    page.on("pageerror", (e) => errors.push(`${vp.name}: ${e.message}`));
    // 外のフォントは CI の揺れの元なので読まない（無くても表示はできる）
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" });
    await page.waitForTimeout(1500);
    // 条文の本文は最初の画面のあとで jobun.json から読む。届いて、検索と「解答からすぐ条文を見る」に使えること
    const jb = await page.evaluate(async () => { if (!window.TENBIN_JOBUN) return "TENBIN_JOBUN が無い";
      const got = await Promise.race([window.TENBIN_JOBUN, new Promise((r) => setTimeout(r, 10000, "時間切れ"))]);
      return got === true && Object.keys(GY_JOBUN).length > 1000 && typeof window.jlScan === "function" ? "" : `届かない（${got}・${Object.keys(GY_JOBUN).length}条・jlScan ${typeof window.jlScan}）`; });
    if (jb) ng(`${vp.name}: 条文の本文（jobun.json）が${jb}`); else ok(`${vp.name}: 条文の本文が jobun.json から届き、条文を開く仕組みが動く`);
    const text = (await page.evaluate(() => document.body.innerText || "")).trim();
    if (text.length < 20) ng(`${vp.name}の画面がほとんど空（${text.length}文字）`);
    else ok(`${vp.name}の画面で開けた（${text.length}文字）`);
    // hidden を付けた枠は、クラスで display を決めていても隠れること（claude.ai 版の外側と同じ。外れると空の枠が出る）
    const shown = await page.evaluate(() => { const d = document.createElement("section"); d.className = "win msg"; d.hidden = true; d.textContent = "x";
      (document.getElementById("app") || document.body).appendChild(d); const v = d.getClientRects().length > 0; d.remove(); return v; });
    if (shown) ng(`${vp.name}: hidden を付けた枠が見えている（外側の [hidden]{display:none!important} が抜けている）`); else ok(`${vp.name}: hidden の枠は隠れる`);
    // 1秒ごとに変わる残り時間（role="timer"）は、数字が変わっても幅と周りの位置が動かないこと（明朝体の数字は字ごとに幅がちがい、スマホで上部がカクカクした。2026-10-31）
    const jit = await page.evaluate(() => {
      if (typeof gyExamOpen !== "function" || typeof gyExamTick !== "function") return null;
      const keep = S.gyExam; gyExamOpen(true); const x = S.gyExam, seen = new Set();
      for (const ms of [0, 1111000, 2222000, 3333000, 4444000, 5555000, 6666000, 7777000, 8888000, 9999000, 10799000, 10801000, 11999000]) {
        x.used = ms; x.t0 = Date.now(); gyExamTick();
        const t = document.querySelector('[role="timer"]').getBoundingClientRect(), q = document.querySelector(".gyq").getBoundingClientRect();
        seen.add([t.width, t.top, q.top].map((v) => Math.round(v * 10) / 10).join("/"));
      }
      gyExamPause(); S.gyExam = keep; showOffice(); return [...seen];
    });
    if (jit === null) ok(`${vp.name}: 模試の画面がないので残り時間の幅は確かめない`);
    else if (jit.length === 1) ok(`${vp.name}: 模試の残り時間の幅と位置が変わらない`);
    else ng(`${vp.name}: 模試の残り時間が変わるたびに幅か位置が動く（${jit.join(" , ")}）。.gytimer の幅を固定する`);
    // 横にはみ出さないこと（文字の大きさ「標準」「大」の両方で、目次・論文式・さがす・学習の記録・模試の画面）。
    // 「大」は .wrap を zoom で拡大するので、端まで貼りつける帯（margin-inline: -16px）が広がって 2px はみ出していた（2026-11-04）
    const wide = await page.evaluate(() => {
      const out = [], keepFs = document.documentElement.dataset.fs || "n";
      const screens = [["目次", () => showOffice()], ["論文式", () => typeof showRonbun === "function" && showRonbun()],
        ["さがす", () => typeof showSearch === "function" && showSearch()], ["学習の記録", () => typeof showRecord === "function" && showRecord()],
        ["学び方の根拠", () => typeof showKonkyo === "function" && showKonkyo()],
        ["行政書士の模試", () => { if (typeof gyExamOpen !== "function") return; const k = S.gyExam; gyExamOpen(true); gyExamPause(); S.gyExam = k; }],
        ...(typeof XM_LIST !== "undefined" ? XM_LIST.filter((c) => c.mocks && c.mocks.length).map((c) => [`${c.short}の模試`, () => { const st = xmSt(c.key), k = st.cur; xmOpen(c, c.mocks[0]); xmPause(); st.cur = k; }]) : [])];
      for (const fs of ["n", "l"]) {
        document.documentElement.dataset.fs = fs;
        for (const [name, go] of screens) { try { go(); } catch (e) { out.push(`${name}（${fs}）: ${e.message}`); continue; }
          const w = document.documentElement.scrollWidth - innerWidth; if (w > 0) out.push(`${name}（文字${fs === "l" ? "大" : "標準"}）で ${w}px`); }
      }
      document.documentElement.dataset.fs = keepFs; showOffice(); return out;
    });
    if (wide.length) ng(`${vp.name}: 横にはみ出す: ${wide.join(" / ")}`); else ok(`${vp.name}: 文字の大きさ標準・大で、目次・模試の画面が横にはみ出さない`);
    // 折りたたみ見出し（summary）の中身が枠の右からはみ出さず、科目一覧の進み具合の棒が縦にそろうこと。
    // 枠の外へ押し出されても画面の横はみ出しには出ない（2026-11-05 論文式の「法律実務基礎（民事）」で棒と数が右にずれていた）
    const sum = await page.evaluate(() => {
      if (typeof showRonbun !== "function") return null;
      const out = [], keepFs = document.documentElement.dataset.fs || "n";
      for (const fs of ["n", "l"]) {
        document.documentElement.dataset.fs = fs; showRonbun();
        const ss = [...document.querySelectorAll("details.kgroup:not(.tbsub) > summary")].filter((s) => s.getClientRects().length);
        // CI は外のフォントを読まず字の幅が狭くなるので、いちばん下の科目名をわざと長くして確かめる
        const kn = ss.length && ss[ss.length - 1].querySelector(".kname"); if (kn) kn.textContent += "（長い科目名の検査）";
        for (const s of ss) { const r = s.getBoundingClientRect();
          for (const c of s.children) { const cr = c.getBoundingClientRect(); if (cr.width && cr.right > r.right + 0.5) out.push(`${s.textContent.trim().slice(0, 12)}（文字${fs === "l" ? "大" : "標準"}）が ${Math.round(cr.right - r.right)}px はみ出す`); } }
        const xs = new Set(ss.map((s) => s.querySelector(".mbar")).filter((b) => b && b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().left)));
        if (xs.size > 1) out.push(`科目の棒の位置がそろわない（文字${fs === "l" ? "大" : "標準"}: ${[...xs].join(",")}px）`);
      }
      document.documentElement.dataset.fs = keepFs; showOffice(); return out;
    });
    if (sum === null) ok(`${vp.name}: 論文式の画面がないので科目一覧のそろいは確かめない`);
    else if (sum.length) ng(`${vp.name}: 論文式の科目一覧: ${sum.join(" / ")}`); else ok(`${vp.name}: 論文式の科目一覧で、名前・棒・数が枠に収まり棒がそろう`);
    // 短い文字（見出し・試験の説明など）は文節で折り返す（「記述307／問」のように数字と単位が割れないように。2026-11-05）
    const wb = await page.evaluate(() => { const e = document.querySelector(".ch-sub"); return e ? [document.documentElement.lang, getComputedStyle(e).wordBreak] : null; });
    if (wb && (wb[0] !== "ja" || wb[1] !== "auto-phrase")) ng(`${vp.name}: 見出しや説明が文節で折り返さない（lang=${wb[0]}・word-break=${wb[1]}）。uxw-css が抜けている`);
    else ok(`${vp.name}: 見出しや説明は文節で折り返す`);
    // 押す所は高さ 44px 以上（WCAG 2.2 の 2.5.5・Apple HIG の 44pt。2026-11-05 学習の記録・画面の色・さがすの例・なぜこの形？が 28〜40px だった）。
    // 文の中のリンク（display: inline の a）と条文リンク（.jl）は除く。文の中の小さなボタン .kjb は ::after で上下に広げていればよい
    const small = [];
    const tap = await page.evaluate(() => {
      const out = [], small = window.__small = [], screens = [["目次", () => { showOffice(); document.querySelectorAll("details").forEach((d) => d.open = true); }],
        ["さがす", () => typeof showSearch === "function" && showSearch()], ["学習の記録", () => typeof showRecord === "function" && showRecord()],
        ["論文の答案", () => { if (typeof showRonbun !== "function" || typeof startWrite !== "function") return; showRonbun(); const w = document.querySelector("[data-write]"); if (w) startWrite(w.dataset.write); }],
        ["論文式", () => typeof showRonbun === "function" && showRonbun()],
        ["分野", () => { showOffice(); const b = document.querySelector(".bnrow"); if (b) b.click(); }],
        ["教科書の単元", () => { showOffice(); const b = document.querySelector(".bnrow"); if (b) b.click(); const n = document.getElementById("bnNext"); if (n) n.click(); }],
        ["科目別の問題", () => { showOffice(); const b = document.querySelector(".bnrow"); if (b) b.click(); const k = document.querySelector(".kmmode"); if (k) k.closest("details")?.setAttribute("open", ""); }]];
      // 2026-11-07 全画面の点検で、科目別の「文を選んで答える」36px・教科書のページの印 22px・10〜11.5px の字が見つかったので、画面を足し、字の大きさも見る
      small.length = 0;
      for (const [name, go] of screens) { try { go(); } catch (e) { out.push(`${name}: ${e.message}`); continue; }
        const tw = document.createTreeWalker(document.getElementById("app"), NodeFilter.SHOW_TEXT); let tn;
        while ((tn = tw.nextNode())) { if (!tn.textContent.trim()) continue; const el = tn.parentElement; if (!el.getClientRects().length || el.closest(".jlbox, .kjbox")) continue;
          const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 11.95) small.push(`${name}「${tn.textContent.trim().slice(0, 10)}」${fs}px`); }
        for (const e of document.querySelectorAll("#app button, #app summary, #app select, #app a")) {
          if (e.closest(".jlbox, .kjbox") || e.classList.contains("jl")) continue;
          const cs = getComputedStyle(e); if (e.tagName === "A" && cs.display === "inline") continue;
          const r = e.getBoundingClientRect(); if (!r.width || !r.height || cs.visibility === "hidden") continue;
          let h = r.height; if (e.classList.contains("kjb")) { const t = parseFloat(getComputedStyle(e, "::after").top); if (t < 0) h -= 2 * t; }
          if (h < 43.5) out.push(`${name}「${(e.textContent || "").trim().slice(0, 12)}」${Math.round(h)}px`);
        }
      }
      showOffice(); return [...new Set(out)];
    });
    small.push(...await page.evaluate(() => [...new Set(window.__small)]));
    // 字は 12px 以上（日本語は画数が多く、小さい字はつぶれる。Material Design の最小 12sp）
    if (small.length) ng(`${vp.name}: 12px より小さい字: ${small.slice(0, 10).join(" / ")}${small.length > 10 ? ` ほか${small.length - 10}か所` : ""}`);
    else ok(`${vp.name}: 目次・論文式・分野・教科書・さがす・学習の記録の字は 12px 以上`);
    if (tap.length) ng(`${vp.name}: 押す所が 44px より低い: ${tap.slice(0, 12).join(" / ")}${tap.length > 12 ? ` ほか${tap.length - 12}か所` : ""}`);
    else ok(`${vp.name}: 目次・論文式・分野・教科書・さがす・学習の記録・論文の答案の押す所は高さ 44px 以上`);
    // 組合せ問題の「文を選んで答える」も 44px（2026-11-11 .kmtop .kmmode が2クラスで強く、uxw-css の 44px が負けて 36px のままだった。
    // 上の押す所の点検は組合せ問題の画面を開けていなかった。問題は混ぜて出るので、出るまで分野と問題の束を順に開く）
    const km = await page.evaluate(async () => {
      for (let s = 0; s < 8; s++) { showOffice(); const bs = document.querySelectorAll(".bnrow"); if (!bs[s]) break; bs[s].click();
        const n = document.querySelectorAll("#app button.gyb:not(.bnu)").length;
        for (let t = 0; t < n; t++) { showOffice(); document.querySelectorAll(".bnrow")[s].click();
          const r = document.querySelectorAll("#app button.gyb:not(.bnu)")[t]; if (!r) break; r.click();
          await new Promise((ok) => setTimeout(ok, 60));
          const k = document.querySelector(".kmtop .kmmode"); if (k) { const h = k.getBoundingClientRect().height; showOffice(); return Math.round(h); } } }
      showOffice(); return null;
    });
    if (km === null) ok(`${vp.name}: 組合せ問題が出なかったので「文を選んで答える」の高さは確かめない`);
    else if (km < 43.5) ng(`${vp.name}: 組合せ問題の「文を選んで答える」が ${km}px（44px 以上にする。.kmtop .kmmode より強い指定で上書き）`);
    else ok(`${vp.name}: 組合せ問題の「文を選んで答える」は ${km}px`);
    // 論文の答案の経過時間（#clock）は、数字が変わっても幅が変わらないこと（明朝体の数字は字ごとに幅がちがい、隣の「目安」が1秒ごとに動いていた。2026-11-06）。
    // CI は明朝体を読まず数字の幅がそろってしまうので、幅を決める指定（min-width）があり、最も長い時間でも収まることも見る
    const clk = await page.evaluate(() => {
      if (typeof showRonbun !== "function" || typeof startWrite !== "function") return null;
      showRonbun(); const w = document.querySelector("[data-write]"); if (!w) return null; startWrite(w.dataset.write);
      const c = document.getElementById("clock"); if (!c) return null; const keep = c.textContent, seen = new Set();
      for (const t of ["0:00", "1:11", "4:44", "8:08", "11:11", "19:59", "38:38", "120:00"]) { c.textContent = "経過 " + t; seen.add(Math.round(c.getBoundingClientRect().width * 10) / 10); }
      const mw = parseFloat(getComputedStyle(c).minWidth) || 0; c.textContent = keep; if (typeof stopTimer === "function") stopTimer(); showOffice();
      return { n: seen.size, mw, ws: [...seen] };
    });
    if (clk === null) ok(`${vp.name}: 論文の答案の画面がないので経過時間の幅は確かめない`);
    else if (clk.n !== 1 || !clk.mw) ng(`${vp.name}: 論文の答案の経過時間の幅が数字で変わる（${clk.ws.join(",")}px・min-width ${clk.mw}px）。#clock の幅を固定する`);
    else ok(`${vp.name}: 論文の答案の経過時間の幅が変わらない`);
    // 肢別○×（2026-12-28）：肢の数・正誤の筋・画面の流れ・今日 択一で解いた問題の肢を出さないこと・スマホ幅で横にはみ出さないこと
    const oxr = await page.evaluate(() => {
      const bad = [], c = TenbinOx.counts(), keys = Object.keys(c);
      for (const k of keys) {
        const items = TenbinOx.pool(k), ids = new Set();
        if (items.length < 300) bad.push(`${k}: 肢が ${items.length} しかない`);
        for (const it of items) { const e = TenbinOx.checkItem({ ...it, art: it.art || "x" }); if (e.length) bad.push(`${k} ${it.id}: ${e.join("・")}`); if (ids.has(it.id)) bad.push(`${k}: id が重なる ${it.id}`); ids.add(it.id); }
      }
      // 正誤の筋：「正しいもの」を選ぶ問題は、全部の肢が取れていれば ○ はちょうど1つ、「誤っているもの」なら × がちょうど1つ
      const qs = [...XM_LIST.flatMap((x) => x.qs), ...GY_GO].filter((q) => q.tf !== false && !q.from), seen = new Set();
      for (const q of qs) { if (seen.has(q.id)) continue; seen.add(q.id);
        const its = TenbinOx.fromQuestion(q); if (its.length !== q.c.length) continue;
        const neg = OX_NEG.test(q.q.split("\n")[0]), yes = its.filter((i) => i.ok).length;
        if (yes !== (neg ? q.c.length - 1 : 1)) bad.push(`${q.id}: ○が ${yes} 個（${neg ? "誤っているもの" : "正しいもの"}の問題）`);
        if (its[q.a].ok === !neg === false) bad.push(`${q.id}: 正解の肢の正誤が逆`); }
      // 画面の流れ
      const flow = [];
      for (const k of ["takken", "gyosei"]) {
        if (k === "gyosei") showGyosei(); else showXm(k);
        const btn = document.querySelector(`[data-ox="${k}"]`); if (!btn) { flow.push(`${k}: 入口が無い`); continue; }
        btn.click(); const mix = document.getElementById("oxMix") || document.getElementById("oxDue"); if (!mix) { flow.push(`${k}: 肢別○×の画面が出ない`); continue; }
        if (!/\d+肢/.test(document.body.innerText)) flow.push(`${k}: 肢の数が出ない`);
        mix.click(); const b0 = document.querySelector(".choices.ox button"); if (!b0) { flow.push(`${k}: 問題が出ない`); continue; }
        if (document.querySelectorAll(".choices.ox button").length !== 2) flow.push(`${k}: ○×のボタンが2つでない`);
        const w = document.documentElement.scrollWidth - innerWidth; if (w > 0) flow.push(`${k}: 出題の画面が ${w}px はみ出す`);
        b0.click(); const m = document.getElementById("msg");
        if (!m || m.hidden || !/理由/.test(m.innerText)) flow.push(`${k}: 答えたあとに理由が出ない`);
        if (!Object.keys(S.ox.s).length) flow.push(`${k}: 記録が残らない`);
      }
      // 今日 択一で解いた問題の肢は、ほかに足りているかぎり出ない
      const q0 = XM_CONF.takken.qs.find((q) => TenbinOx.fromQuestion(q).length), its0 = TenbinOx.fromQuestion(q0).map((i) => i.id);
      S.ox.day[q0.id] = today();
      for (let n = 0; n < 20; n++) if (TenbinOx.deck(TenbinOx.pool("takken")).some((i) => its0.includes(i.id))) { flow.push("今日 択一で解いた問題の肢が出た"); break; }
      delete S.ox.day[q0.id];
      // 有料側から肢を足せること（形の悪いものは入らない）
      const n0 = TenbinOx.pool("takken").length, added = TenbinOx.register("takken", [{ id: "tk-n999.1", of: "tk-n999", sub: "権利関係", topic: "試験", text: "これは検査用の記述です。", ok: true, why: "検査用の理由です。", art: "検査" }, { id: "x" }]);
      if (added !== 1 || TenbinOx.pool("takken").length !== n0 + 1) flow.push("TenbinOx.register が肢を足せない");
      S.ox = { r: {}, s: {}, day: {} }; showOffice();
      return { bad: [...bad.slice(0, 8), ...flow], c };
    });
    if (oxr.bad.length) ng(`${vp.name}: 肢別○×: ${oxr.bad.join(" / ")}`); else ok(`${vp.name}: 肢別○×の肢（${Object.entries(oxr.c).map(([k, v]) => `${k} ${v.ox}`).join("・")}）・正誤の筋・画面の流れが通る`);
    await page.close();
  }
  // AIの添削・採点の並び（2026-11-07 satou「AI添削の部分がわかりづらい」）：ボタン → 結果（点数・添削の見出し）→ ほかの方法、の順。
  // 無料のAIの説明は一言だけ見せ、くわしい話とほかの方法は閉じておく。結果がほかの方法の欄の下に埋もれないようにする（無料のAIは偽の応答）。
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`AIの添削: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.route("https://tenbin-aigrade.sato1212aaaaa.workers.dev/**", async (r) => {
      const n = JSON.parse(r.request().postData()).prompt.split("# 採点の観点")[1].split("\n# ")[0].split("\n").filter((l) => /^\d+\. /.test(l)).length;
      await r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify({ text: `【総評】よい。\n【良い点】\n・結論\n【直すとよい点】\n・理由\n【書き直し例】例。\n観点判定：${"○".repeat(n)}` }) });
    });
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const has = await page.evaluate(() => typeof agMount === "function" && typeof writeCompare === "function");
    if (!has) ok("AIの添削の部品がない版なので並びは確かめない");
    else {
      await page.evaluate(() => { const p = probs().find((x) => !x.big); S.drafts[p.id] = ["問題提起", "規範", "あてはめ", "結論"]; writeCompare(p.id); });
      await page.waitForSelector("#ai:not([hidden]) .agMore:not([hidden])");
      await page.click("#ai .agGo"); await page.waitForSelector("#ai .agScore:not([hidden])");
      const r = await page.evaluate(() => {
        const a = document.getElementById("ai"), pos = (s) => a.querySelector(s), before = (x, y) => !!(pos(x).compareDocumentPosition(pos(y)) & Node.DOCUMENT_POSITION_FOLLOWING);
        const fn = pos(".agFreeNote"), shown = [...fn.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
        return { order: before(".agGo", ".agRes") && before(".agRes", ".agMore"), heads: [...a.querySelectorAll(".agSec h4")].map((h) => h.textContent).join(","),
          free: shown.length, closed: [...a.querySelectorAll(".agFreeMore, .agChatBox, .agApiBox")].every((d) => !d.open),
          small: (a.querySelectorAll("details").forEach((d) => d.open = true), [...a.querySelectorAll("button, summary")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.trim().slice(0, 12))) };
      });
      // 論文の答え合わせは、自分の答案と模範答案の見比べが先、AIの添削はその下（解説の上）。模範答案はスマホでも最初から開いておく（2026-11-29 案 B）
      const ord = await page.evaluate(() => { const ai = document.getElementById("ai"), cmps = [...$app.querySelectorAll("section.cmp")], k = $app.querySelector(".kaisetsu"), F = Node.DOCUMENT_POSITION_FOLLOWING;
        return { after: !!(ai && cmps.length && (cmps.at(-1).compareDocumentPosition(ai) & F)), beforeK: !k || !!(ai.compareDocumentPosition(k) & F),
          closed: [...$app.querySelectorAll("details.modeld")].filter((d) => !d.open).length }; });
      if (ord.after && ord.beforeK && !ord.closed) ok("論文の答え合わせは、見比べ→AIの添削→解説の順で、模範答案は最初から開いている");
      else ng(`論文の答え合わせの並び（見比べのあとにAI:${ord.after}・解説の前:${ord.beforeK}・閉じた模範答案:${ord.closed}）`);
      // 参考判例の引用（判例名・裁判所・日付・事件番号・掲載誌）の途中にボタンを入れない（2026-11-29「カードで学ぶ」が判例名と裁判所のあいだに入り、引用が2つに切れていた）
      const cut = await page.evaluate(async () => { for (const p of probs().filter((x) => !x.big)) { S.drafts[p.id] = S.drafts[p.id] || ["a", "b", "c", "d"]; writeCompare(p.id); await new Promise((r) => setTimeout(r, 0)); if (document.querySelector("#app ul.cites .hrbtn")) break; } return [...document.querySelectorAll("#app ul.cites > li")].filter((li) => { const k = [...li.childNodes]; const i = k.findIndex((n) => n.nodeName === "BUTTON"); return i >= 0 && k.slice(i + 1).some((n) => n.nodeName !== "BUTTON" && (n.textContent || "").trim()); }).length + (document.querySelector("#app ul.cites .hrbtn") ? 0 : 1000); });
      if (cut >= 1000) ng("参考判例に「カードで学ぶ」が付いた論文が見つからない（検査が空回りする）"); else if (cut) ng(`参考判例の引用の途中にボタンがある（${cut}件）。ボタンは引用の後ろに置く`); else ok("参考判例のボタンは引用の後ろにある");
      if (r.order && r.heads === "総評,良い点,直すとよい点,書き直し例" && r.free <= 30 && r.closed && !r.small.length) ok("AIの添削は、ボタン→点数と見出しつきの添削→ほかの方法（閉じている）の順で出て、押す所はすべて 44px 以上");
      else ng(`AIの添削の並びが崩れている（ボタン→結果→ほかの方法:${r.order}・見出し:${r.heads}・無料の説明の字数:${r.free}・閉じている:${r.closed}・44px 未満:${r.small.join("／")}）`);
    }
    await page.close();
  }
  // ホームの「今日の学習」は前に使った試験から始まる（2026-11-07。行政書士などを使う人にも①が論文になっていた）。
  // 前に使った試験の行には「前回の続き」の印が1つだけ付き、「今日の学習を始める」でその試験の問題が始まる。使ったことがなければ①は論文のまま
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`ホームの前回の続き: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    for (const [k, name] of [[null, ""], ["gyosei", "行政書士"], ["xm:takken", "宅建"], ["ronbun", ""]]) {
      await page.goto(url, { waitUntil: "load" });
      await page.evaluate((k) => { localStorage.clear(); if (k) localStorage.setItem("tenbin-last-exam", JSON.stringify([k])); }, k);
      await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1200);
      const r = await page.evaluate(() => ({ first: (document.querySelector("#app .todo button") || {}).textContent || "",
        tags: document.querySelectorAll("#app .uxw-last").length, inTop: !!document.querySelector("#app .exlist .exrow:first-child .uxw-last") }));
      if (!k) { if (r.tags || r.first.includes("前回の続き")) bad.push(`使ったことがないのに前回の続きが出る`); continue; }
      if (r.tags !== 1 || !r.inTop) bad.push(`${k}: 「前回の続き」の印が先頭の試験に1つではない（${r.tags}）`);
      if (k === "ronbun") { if (r.first.includes("前回の続き")) bad.push("論文のときに①が試験の続きになる"); continue; }
      if (!r.first.includes(name) || !r.first.includes("前回の続き")) bad.push(`${k}: 今日の学習の①が前に使った試験でない（${r.first.trim().slice(0, 30)}）`);
      await page.click("#startToday"); await page.waitForTimeout(600);
      if (!(await page.evaluate(() => /1\/10/.test(document.getElementById("app").innerText)))) bad.push(`${k}: 「今日の学習を始める」で問題が始まらない`);
    }
    if (bad.length) ng(`ホームの前回の続き: ${bad.join(" / ")}`); else ok("ホームの「今日の学習」は前に使った試験から始まり、その試験に「前回の続き」の印が付く");
    await page.close();
  }
  // 択一の答え合わせは短く、選択肢の文は1回だけ（2026-11-29 satou「問題・回答の画面がごちゃっとしている」「同じ文言が2つ並ばないように」）。
  // 答えたら、結果の見出しが選択肢の上・各選択肢のすぐ下に正誤と理由・くわしい解説と根拠条文は畳む・スマホで3.5画面以内
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`択一の答え合わせ: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const keys = await page.evaluate(() => typeof XM_CONF === "object" ? Object.keys(XM_CONF) : []);
    const bad = [];
    for (const k of keys) {
      await page.evaluate((k) => { const c = XM_CONF[k]; xmRun(c, { deck: c.qs.filter((q) => !q.kumi).slice(0, 1), i: 0, right: 0, title: c.short }); }, k);
      await page.waitForTimeout(200);
      if (!(await page.$('#app .choices button[data-i="1"]'))) continue;
      await page.click('#app .choices button[data-i="1"]'); await page.waitForTimeout(600);
      const r = await page.evaluate(() => { const a = document.getElementById("app"), ch = a.querySelector(".choices"), btns = [...ch.querySelectorAll(":scope > button")];
        const text = a.innerText.replace(/\s+/g, ""), res = a.querySelector(".gyres");
        const twice = btns.map((b) => (b.querySelector("span:not(.key)") || {}).textContent || "").map((t) => t.replace(/\s+/g, "")).filter((t) => t.length > 8 && text.split(t).length - 1 > 1);
        return { twice: twice.length, why: btns.filter((b) => b.nextElementSibling && b.nextElementSibling.matches(".chwhy")).length, n: btns.length,
          resTop: !!(res && (res.compareDocumentPosition(ch) & Node.DOCUMENT_POSITION_FOLLOWING)),
          open: document.querySelectorAll("#msg details.jobun[open], #msg details.chdet[open]").length, tall: document.documentElement.scrollHeight / innerHeight }; });
      if (r.twice) bad.push(`${k}: 選択肢の文が2回出る（${r.twice}つ）`);
      if (r.why !== r.n) bad.push(`${k}: 選択肢のすぐ下に理由が無い（${r.why}/${r.n}）`);
      if (!r.resTop) bad.push(`${k}: 結果の見出しが選択肢の上に無い`);
      if (r.open) bad.push(`${k}: くわしい解説・根拠条文が開いたまま（${r.open}）`);
      if (r.tall > 3.5) bad.push(`${k}: 長さ 画面${r.tall.toFixed(1)}個分（3.5まで）`);
    }
    if (!keys.length) ng("択一の答え合わせ: 試験（XM_CONF）が見つからない");
    else if (bad.length) ng(`択一の答え合わせ: ${bad.join(" / ")}`); else ok(`択一の答え合わせ（${keys.length}試験）は、結果→選択肢ごとの正誤と理由→ポイントの順で、選択肢の文は1回だけ・解説と条文は畳んである`);
    await page.close();
  }
  // 出口と見出しをそろえる（2026-11-29 点検の案 C・D）：事件の途中・論文の答え合わせにも上の「‹ 目次」、論文の画面で見出しの「依頼」を札でくり返さない、
  // ドリルに出る事件の論点の問題には事件名と事件メモ
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`出口と見出し: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      if (typeof CASES === "undefined" || typeof issue !== "function") return null;
      const tick = () => new Promise((res) => setTimeout(res, 0)), bad = [], top = () => !!$app.querySelector(":scope > .chapter-head .topback");
      const c = CASES[0]; issue({ c, score: 0, total: 9, missed: [], order: c.facts.map((f, i) => i) }, 0); await tick();
      if (!top()) bad.push("事件の論点の画面に「‹ 目次」が無い");
      const p = probs().find((x) => !x.big); S.drafts[p.id] = ["a", "b", "c", "d"]; writeCompare(p.id); await tick();
      if (!top()) bad.push("論文の答え合わせに「‹ 目次」が無い");
      startWrite(p.id); await tick();
      const head = ($app.querySelector(":scope > .chapter-head") || {}).textContent || "", tags = [...$app.querySelectorAll(".facts .qhead .tag")].map((t) => t.textContent.trim());
      const dup = tags.filter((t) => t.length >= 2 && head.includes(t)); if (dup.length) bad.push(`論文の画面で見出しと同じ札: ${dup.join("・")}`);
      const q = Object.values(BANK).find((x) => /-q\d+$/.test(x.id)); drillQ({ deck: [q], i: 0, right: 0, retry: [] }); await tick();
      const cs = CASES.find((x) => q.id.startsWith(x.id + "-q")), sum = ($app.querySelector(".drctx > summary") || {}).textContent || "";
      if (!cs || !sum.includes(cs.title)) bad.push(`ドリルの事件の問題に事件名が無い（${q.id}）`);
      showOffice(); return bad;
    });
    if (r === null) ok("事件の問題が無いので出口と見出しは確かめない");
    else if (r.length) ng(`出口と見出し: ${r.join(" / ")}`); else ok("事件の途中・論文の答え合わせにも「‹ 目次」があり、論文の札は見出しをくり返さず、ドリルの事件の問題には事件名が出る");
    await page.close();
  }
  // どの画面でも右上の「⚙ 設定」から文字の大きさ・画面の色を変えられる（2026-11-07 satou「ホーム画面からでないと設定を変更できない」）
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`設定: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1200);
    const bad = [];
    const btnOk = () => page.evaluate(() => { const b = document.querySelector("#app .uxwSetBtn"); if (!b) return "なし"; const r = b.getBoundingClientRect(); return r.height >= 43.5 && r.width > 0 ? "" : `高さ${Math.round(r.height)}px`; });
    let m = await btnOk(); if (m) bad.push(`ホームの設定ボタン: ${m}`);
    await page.evaluate(() => showShiken()); await page.click("#goGyosei"); await page.waitForTimeout(500);
    m = await btnOk(); if (m) bad.push(`行政書士の画面の設定ボタン: ${m}`);
    if (m !== "なし") { await page.click("#app .uxwSetBtn"); await page.waitForTimeout(200); }
    if (m === "なし") {} else if (!(await page.evaluate(() => document.getElementById("uxwSet")?.open))) bad.push("設定の窓が開かない");
    else {
      await page.click('#uxwSet [data-fs="l"]'); await page.click('#uxwSet [data-th="paper"]');
      const st = await page.evaluate(() => ({ fs: document.documentElement.dataset.fs, th: document.documentElement.dataset.theme, lfs: localStorage.getItem("tenbin-fs"), lth: localStorage.getItem("tenbin-theme"),
        pressed: [...document.querySelectorAll("#uxwSet [data-fs][aria-pressed=true], #uxwSet [data-th][aria-pressed=true]")].map((b) => b.textContent).join("・"),
        exam: [...document.querySelectorAll("#uxwSet .uxwExams [aria-pressed=true]")].map((b) => b.textContent).join("・") }));
      if (st.fs !== "l" || st.lfs !== "l") bad.push(`文字の大きさが変わらない（${st.fs}/${st.lfs}）`);
      if (st.th !== "paper" || st.lth !== "paper") bad.push(`画面の色が変わらない（${st.th}/${st.lth}）`);
      if (st.pressed !== "大・紙（明るい）") bad.push(`押した印がずれる（${st.pressed}）`);
      // いま勉強している試験にも印が付く（2026-11-29 まで、窓を開くたびに試験の印を消していた）
      if (st.exam !== "行政書士試験") bad.push(`いま勉強している試験の印がない・ずれる（${st.exam || "なし"}）`);
      await page.click("#uxwSet .uxclose");
      if (await page.evaluate(() => document.getElementById("uxwSet").open)) bad.push("「閉じる」で閉じない");
      if (!/行政書士/.test(await page.evaluate(() => document.querySelector("#app .chapter-head")?.textContent || ""))) bad.push("設定を閉じたら元の画面でない");
    }
    if (bad.length) ng(`設定ボタン: ${bad.join(" / ")}`); else ok("どの画面でも右上の設定から文字の大きさ・画面の色を変えられる");
    await page.close();
  }
  // 試験の対策の画面では、長い説明は最初の1文と今の様子（まだ模試に出ていない問題の数など）だけ見せ、残りは「くわしい説明」にしまう（2026-11-07）。
  // 見えている説明は1つ120字まで。今の様子は閉じた中に入れない
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`長い説明: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    for (const k of ["shoshi", "yobi", "takken"]) {
      await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1000); await page.evaluate(() => showShiken());
      const b = await page.$(`#app .xmentry[data-k="${k}"]`); if (!b) { bad.push(`${k}: 入口がない`); continue; }
      await b.click(); await page.waitForTimeout(500);
      const r = await page.evaluate(() => ({ n: document.querySelectorAll("#app details.uxwMore").length,
        long: [...document.querySelectorAll("#app > section.win > p.note")].filter((p) => p.textContent.length > 120 && !p.querySelector("button, a, input, select")).map((p) => p.textContent.slice(0, 20)),
        hidNow: [...document.querySelectorAll("#app details.uxwMore")].some((d) => /まだ模試に出ていない/.test(d.textContent)) }));
      if (!r.n) bad.push(`${k}: 「くわしい説明」がない`);
      if (r.long.length) bad.push(`${k}: 長い説明が出たまま（${r.long.join("・")}）`);
      if (r.hidNow) bad.push(`${k}: まだ模試に出ていない問題の数が閉じた中にある`);
    }
    if (bad.length) ng(`試験の対策の長い説明: ${bad.join(" / ")}`); else ok("試験の対策の画面で長い説明は「くわしい説明」にしまわれ、今の様子は見えている");
    await page.close();
  }
  // 初めて開いた人にだけ「どの試験の勉強をしますか？」を出す。選ぶとホームの①がその試験になり、二度と出ない。「あとで選ぶ」でも二度と出ない。
  // 設定の窓からも選び直せる（2026-11-07。NN/g「Mobile-App Onboarding」）
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`初めての質問: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    const fresh = async () => { await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1200); };
    const card = () => page.evaluate(() => !!document.querySelector("#app .uxwOnb"));
    const first = () => page.evaluate(() => (document.querySelector("#app .todo button") || {}).textContent || "");
    await fresh();
    if (!(await card())) bad.push("初めて開いても質問が出ない");
    else {
      const b = await page.$("#app .uxwOnb .uxwExams button:has-text('宅建')");
      if (!b) bad.push("質問に宅建がない"); else {
        await b.click(); await page.waitForTimeout(500);
        if (await card()) bad.push("選んでも質問が消えない");
        if (!/宅建/.test(await first())) bad.push(`選んでも①が宅建でない（${(await first()).trim().slice(0, 20)}）`);
        await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1000);
        if (await card()) bad.push("選んだあと開き直すと、また質問が出る");
      }
    }
    await fresh();
    if (await card()) { await page.click("#app .uxwOnb .uxwLater"); await page.waitForTimeout(300);
      if (await card()) bad.push("「あとで選ぶ」で消えない");
      await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1000); if (await card()) bad.push("「あとで選ぶ」のあと開き直すと、また質問が出る"); }
    // 使ったことのある人（記録がある人）には出ない
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem("roppo-quest-v2", JSON.stringify({ stats: { q1: [1, 1] } })); }); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1000);
    if (await card()) bad.push("記録のある人にも質問が出る");
    // 設定の窓から選び直す（ホーム以外の画面でも選べる）
    await page.evaluate(() => showShiken()); await page.click("#goGyosei"); await page.waitForTimeout(400);
    const sb = await page.$("#app .uxwSetBtn");
    if (sb) { await sb.click(); await page.waitForTimeout(200);
      const eb = await page.$("#uxwSet .uxwExams button:has-text('司法書士')");
      if (!eb) bad.push("設定の窓に試験の選択がない"); else { await eb.click(); await page.click("#uxwSet .uxclose");
        await page.evaluate(() => showOffice()); await page.waitForTimeout(400);
        if (!/司法書士/.test(await first())) bad.push(`設定で選んでも①が司法書士でない（${(await first()).trim().slice(0, 20)}）`); } }
    if (bad.length) ng(`初めての質問: ${bad.join(" / ")}`); else ok("初めて開いた人にだけ試験を聞き、選んだ試験がホームの①になる（設定からも選び直せる）");
    await page.close();
  }
  // 初めて開いた人の画面が、描いたあとにずれないこと（CLS。Lighthouse の速さの点の 25% を占め、0.1 以下が「良い」。web.dev/articles/cls）。
  // ホームを描いたあとに上へ枠を足すと、下のものが押し下げられてずれる（2026-11-09 週1の Lighthouse で速さ 36 点。shared-workflows incidents/2026-11-09-tenbin-lighthouse-cls.md）
  for (const vp of [{ name: "スマホ", width: 390, height: 844 }, { name: "PC", width: 1280, height: 800 }]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    page.on("pageerror", (e) => errors.push(`画面のずれ ${vp.name}: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.addInitScript(() => { window.__cls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls.push([e.value, e.sources.map((s) => (s.node && (s.node.className || s.node.nodeName)) || "?").join(",")]); }).observe({ type: "layout-shift", buffered: true }); });
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const ls = await page.evaluate(() => window.__cls), sum = ls.reduce((a, x) => a + x[0], 0);
    if (sum > 0.1) ng(`${vp.name}: 初めて開いた画面が描いたあとにずれる（CLS ${sum.toFixed(3)}、0.1 まで）: ${ls.filter((x) => x[0] > 0.01).map((x) => `${x[1]} ${x[0].toFixed(3)}`).join(" / ")}`);
    else ok(`${vp.name}: 初めて開いた画面が描いたあとにずれない（CLS ${sum.toFixed(3)}）`);
    await page.close();
  }
  // 戻るをそろえる（2026-11-07）：試験の対策の画面に、古い一覧へ行く「試験の一覧にもどる」は出さない。
  // 教科書の単元は上の「‹ 分野」で、下の「分野の目次」と同じ画面へ戻れる
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`戻る: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    const go = async () => { await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); }); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1000); };
    await go();
    for (const k of ["takken", "shoshi"]) {
      await page.evaluate(() => showShiken()); await page.waitForTimeout(300);
      const b = await page.$(`#app .xmentry[data-k="${k}"]`); if (!b) { bad.push(`${k}: 入口がない`); continue; }
      await b.click(); await page.waitForTimeout(400);
      const r = await page.evaluate(() => ({ old: !!document.getElementById("xmBackL"), home: !!document.querySelector("#app #home") }));
      if (r.old) bad.push(`${k}: 「試験の一覧にもどる」が出る`); if (!r.home) bad.push(`${k}: 「目次にもどる」がない`);
    }
    await go(); await page.evaluate(() => showBunya());
    const row = await page.$("#app .bnrow");
    if (row) { await row.click(); await page.waitForTimeout(300); const nx = await page.$("#bnNext");
      if (nx) { await nx.click(); await page.waitForTimeout(400);
        const top = await page.$("#app > .chapter-head .topback");
        if (!top) bad.push("教科書の単元の上に戻る所がない");
        else { await top.click(); await page.waitForTimeout(400); const viaTop = await page.evaluate(() => document.querySelector("#app > .chapter-head")?.textContent || "");
          await go(); await page.evaluate(() => showBunya()); await page.click("#app .bnrow"); await page.waitForTimeout(300); await page.click("#bnNext"); await page.waitForTimeout(400);
          const lst = await page.$("#tbList"); if (!lst) bad.push("教科書の単元の下に「分野の目次」がない"); else { await lst.click(); await page.waitForTimeout(400);
            const viaList = await page.evaluate(() => document.querySelector("#app > .chapter-head")?.textContent || "");
            if (viaTop !== viaList) bad.push(`上の「‹ 分野」と下の「分野の目次」の行き先がちがう（${viaTop.slice(0, 12)}・${viaList.slice(0, 12)}）`); } } } }
    if (bad.length) ng(`戻る: ${bad.join(" / ")}`); else ok("試験の対策の画面の戻るは「目次にもどる」1つ、教科書の単元は上からも分野へ戻れる");
    await page.close();
  }
  // 試験の対策の画面を短くする（2026-11-07）：「分野から選ぶ」はスマホでも2列。司法書士の合否の判定は、模試を受ける前は表を「基準点と合格点」にしまう
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`分野の2列: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    for (const sel of ['.xmentry[data-k="shoshi"]', '.xmentry[data-k="takken"]', "#goGyosei"]) {
      await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); }); await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1000);
      await page.evaluate(() => showShiken());
      const b = await page.$("#app " + sel); if (!b) { bad.push(`${sel}: 入口がない`); continue; }
      await b.click(); await page.waitForTimeout(400);
      const r = await page.evaluate(() => { const bs = [...document.querySelectorAll("#app .wlist > button.gyb")].filter((x) => !/trap/.test(x.dataset.r || x.dataset.gk || ""));
        const tops = bs.map((x) => Math.round(x.getBoundingClientRect().top)); const rows = new Set(tops).size;
        const j = document.querySelector("#app section.skjudge"); const open = j ? [...j.querySelectorAll("table")].some((t) => !t.closest("details:not([open])")) : null;
        return { n: bs.length, rows, open, msg: j ? /受けると判定/.test(j.innerText) : null }; });
      if (r.n >= 4 && r.rows > Math.ceil(r.n / 2)) bad.push(`${sel}: 分野の一覧が2列でない（${r.n}個が${r.rows}行）`);
      if (sel.includes("shoshi")) { if (r.open) bad.push("司法書士: 模試を受ける前なのに未受験の表が出たまま"); if (!r.msg) bad.push("司法書士: 「受けると判定が出ます」が見えない"); }
    }
    if (bad.length) ng(`試験の対策の画面: ${bad.join(" / ")}`); else ok("試験の対策の画面で分野は2列、模試を受ける前の合否の表はしまってある");
    await page.close();
  }
  // 全ゲーム共通の入口（2026-11-29）：「感想・質問を送る」は共通の Googleフォームを天秤の書の名前つきで開き、「共有」は共有の窓（X・LINE・コピー）を開く
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`感想と共有の入口: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.route(/docs\.google\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    await page.goto(url, { waitUntil: "load" });
    const fb = page.locator('#tenbin-foot a[data-feedback]');
    const box = await fb.boundingBox(); if (!box || Math.round(box.height) < 44) bad.push(`「感想・質問を送る」の押せる高さが44px未満（${box && box.height}）`);
    const [pop] = await Promise.all([page.waitForEvent("popup", { timeout: 5000 }).catch(() => null), fb.click()]);
    const href = await fb.getAttribute("href");
    if (!href || !href.startsWith("https://docs.google.com/forms/") || !decodeURIComponent(href).includes("天秤の書")) bad.push(`「感想・質問を送る」が共通のフォームを天秤の書の名前で開かない（${href}）`);
    if (pop) await pop.close();
    await page.locator('#tenbin-foot a[data-share]').click();
    const sh = await page.evaluate(() => { const d = [...document.querySelectorAll("dialog[open]")].pop(); return d ? { x: !!d.querySelector('a[href^="https://x.com/intent/tweet"]'), line: !!d.querySelector('a[href^="https://line.me/R/share"]') } : null; });
    if (!sh || !sh.x || !sh.line) bad.push("「共有」で X・LINE のある共有の窓が開かない");
    if (bad.length) ng(`感想と共有の入口: ${bad.join(" / ")}`); else ok("「感想・質問を送る」は共通のフォームを天秤の書の名前で開き、「共有」は X・LINE の窓を開く");
    await page.close();
  }
  // 分野の画面の論文の一覧を短くする（2026-11-11）：8問を越えたら最初の6問と復習・書きかけだけ見せ、「残り〇問も見る」で全部出す。
  // 17問が並んでページの半分近くを占めていた（NN/g の Progressive Disclosure：よく使う物を先に、残りは求められたら出す）
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`分野の論文の一覧: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = []; let seen = 0;
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); }); await page.reload({ waitUntil: "load" });
    for (let i = 0; i < 12; i++) {
      const has = await page.evaluate((i) => { showOffice(); const b = document.querySelectorAll(".bnrow")[i]; if (!b) return false; b.click(); return true; }, i); if (!has) break;
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => { const name = (document.querySelector("#app > .chapter-head")?.textContent || "").replace(/‹ 目次|⚙ 設定/g, "");
        const w = [...document.querySelectorAll("#app > section.wlist")].find((x) => /論文/.test(x.previousElementSibling?.textContent || "")); if (!w) return { name, n: 0 };
        const bs = [...w.querySelectorAll(":scope > button[data-write]")], vis = bs.filter((b) => b.getClientRects().length).length, more = w.querySelector("button.uxwAll");
        const r = { name, n: bs.length, vis, label: more ? more.textContent : "" }; if (more) { more.click(); r.after = bs.filter((b) => b.getClientRects().length).length; r.left = !!w.querySelector("button.uxwAll"); }
        return r; });
      if (r.n > 8) { seen++;
        if (r.vis > 8 || !r.label) bad.push(`${r.name}: 論文${r.n}問が全部並んでいる（${r.vis}問見えている）`);
        else { if (!r.label.includes(`残り${r.n - r.vis}問`) || !r.label.includes(`全${r.n}問`)) bad.push(`${r.name}: 「${r.label}」の数が合わない（${r.n}問中${r.vis}問見えている）`);
          if (r.after !== r.n || r.left) bad.push(`${r.name}: 「残り〇問も見る」を押しても全部出ない（${r.after}/${r.n}問）`); } }
    }
    if (!seen) bad.push("論文が9問以上ある分野が見つからない（分野の画面の作りが変わった？）");
    if (bad.length) ng(`分野の論文の一覧: ${bad.join(" / ")}`); else ok(`分野の論文の一覧は、長いとき最初の数問だけ見せ「残り〇問も見る」で全部出る（${seen}分野）`);
    await page.close();
  }
  // 札の中の字が札の右からはみ出さない（2026-11-15 分野の教科書の札を2列にしたら「労働契約の成立と終了・約6分・3問」が 11px はみ出していた。
  // 画面の横はみ出しは外側の余白に隠れて出ないので、札ごとに中身の右端を比べる。閉じた折りたたみも開いて、分野と試験の対策の画面で見る）
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`札のはみ出し: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = []; let n = 0;
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); }); await page.reload({ waitUntil: "load" });
    const goes = await page.evaluate(() => { showOffice(); return [...document.querySelectorAll(".bnrow")].map((_, i) => ["bn", i]).concat([...document.querySelectorAll("#app .exlist .exrow")].map((_, i) => ["ex", i])); });
    for (const [k, i] of goes) {
      await page.evaluate(([k, i]) => { showOffice(); (k === "bn" ? document.querySelectorAll(".bnrow") : document.querySelectorAll("#app .exlist .exrow"))[i].click(); }, [k, i]);
      await page.waitForTimeout(150);
      const r = await page.evaluate(() => { document.querySelectorAll("#app details").forEach((d) => { d.open = true; }); const out = [], name = (document.querySelector("#app > .chapter-head")?.textContent || "").replace(/‹ 目次|‹ 分野|⚙ 設定/g, "");
        for (const b of document.querySelectorAll("#app .wlist > button, #app .exlist > button")) { const br = b.getBoundingClientRect(); if (!br.width) continue;
          for (const c of b.querySelectorAll("span")) { const cr = c.getBoundingClientRect(); if (cr.width && cr.right > br.right + 0.5) { out.push(`${name}「${c.textContent.trim().slice(0, 14)}」${Math.round(cr.right - br.right)}px`); break; } } }
        return out; });
      n++; bad.push(...r);
    }
    // ホームの試験の一覧は、問題数を先に出し（「記述320問」と読めないように）、本試験までの日数は1行で
    const home = await page.evaluate(() => { showShiken(); const out = [];
      for (const s of document.querySelectorAll("#app .exlist .exrow .ch-sub:first-of-type")) { const t = s.textContent;
        if (/[^\d]\d+問(本試験|$)/.test(t) && !/^論文/.test(t)) out.push(`数が後ろ「${t.slice(0, 20)}」`);
        const d = s.querySelector(".uxwD"); if (d && d.getClientRects().length > 1) out.push(`日数が折り返す「${t.slice(0, 20)}」`); }
      return out; });
    bad.push(...home);
    if (bad.length) ng(`札のはみ出し・試験の一覧: ${[...new Set(bad)].slice(0, 10).join(" / ")}`); else ok(`分野・試験の対策の画面（${n}画面）で札の中身がはみ出さず、ホームの試験の一覧は問題数が先`);
    await page.close();
  }
  // 試験の対策の画面で、毎日使う「分野から選ぶ」は上の「10問解く」のすぐ下（2026-11-21 模試の下、スマホで1374〜2212px にあった。
  // W3C WAI「Make it Easy to Find the Most Important Tasks and Features」）。学習の記録は、増減0を「0多い」と書かない
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`分野から選ぶの位置: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = []; let n = 0;
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); }); await page.reload({ waitUntil: "load" });
    const rows = await page.evaluate(() => { showOffice(); return document.querySelectorAll("#app .exlist .exrow").length; });
    for (let i = 0; i < rows; i++) {
      await page.evaluate((i) => { showOffice(); document.querySelectorAll("#app .exlist .exrow")[i].click(); }, i); await page.waitForTimeout(150);
      const r = await page.evaluate(() => { const name = (document.querySelector("#app > .chapter-head")?.textContent || "").replace(/‹ 目次|⚙ 設定/g, "");
        const h = [...document.querySelectorAll("#app > h2.section-label")].find((x) => /^(分野|形式と科目)から選ぶ/.test(x.textContent.trim())); if (!h) return null;
        return { name, ok: !!h.previousElementSibling?.matches("section.today"), top: Math.round(h.getBoundingClientRect().top + scrollY) }; });
      if (!r) continue; n++;
      if (!r.ok || r.top > 600) bad.push(`${r.name}: 「分野から選ぶ」が上の枠のすぐ下にない（${r.top}px）`);
    }
    if (!n) bad.push("「分野から選ぶ」のある試験の対策の画面が見つからない（画面の作りが変わった？）");
    const wk = await page.evaluate(async () => { if (typeof showRecord !== "function") return null; showRecord(); await new Promise((ok) => setTimeout(ok, 100)); const t = document.querySelector(".rcweek .note")?.textContent || ""; showOffice(); return t; });
    if (wk !== null && /より0(多い|少ない)/.test(wk)) bad.push(`学習の記録「${wk}」`);
    if (bad.length) ng(`分野から選ぶの位置・記録の言い方: ${bad.join(" / ")}`); else ok(`試験の対策の画面（${n}画面）で「分野から選ぶ」は上の枠のすぐ下、学習の記録は増減0を「同じ」と書く`);
    await page.close();
  }
  // 応援のお願い: 何も解いていないうちは出ない。10問を越えて目次を開くと1回だけ出る。「もう出さない」のあとは出ない
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`応援: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    const vis = () => page.evaluate(() => { const b = document.getElementById("tenbin-kofi"); return !!b && b.style.display !== "none"; });
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const v0 = await vis();
    // 控えの案内は「あとで」にしておく（両方が同時に出ないことは別に確かめる）
    await page.evaluate(() => { const st = { cases: {}, essays: {}, stats: {} }; for (let i = 0; i < 12; i++) st.stats["q" + i] = [1, 1];
      localStorage.setItem("roppo-quest-v2", JSON.stringify(st)); localStorage.setItem("tenbin-lastexp", String(Date.now())); });
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1500);
    const v1 = await vis();
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1500);
    const v2 = await vis(); // 同じ節目では二度出ない
    await page.evaluate(() => { localStorage.removeItem("tenbin-kofi-step"); localStorage.removeItem("tenbin-kofi-last"); localStorage.setItem("tenbin-kofi-never", "1"); });
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1500);
    const v3 = await vis();
    if (!v0 && v1 && !v2 && !v3) ok("応援のお願いは節目に1回だけ出て、「もう出さない」で止まる");
    else ng(`応援のお願いの出かたがおかしい（記録なし:${v0}・10問越え:${v1}・2回目:${v2}・もう出さない:${v3}）`);
    await page.close();
  }
  // 論文の問題と解説（2026-11-06）：どの論文も目次の分野に入り、模範答案・解説に書いた判例の日付はすべて参考判例（CITES）にある。
  // 解説（KAISETSU）はすべての論文（予備試験の実務基礎も）にあり、実在の問題にだけ付き、3項目そろい、模範答案の下・参考判例の上に出る
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`論文の解説: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      if (typeof KAISETSU === "undefined") return null;
      const bad = [], dates = new Set(CITES.map((c) => c.date)), inBunya = new Set(Object.values(BUNYA).flat().flatMap((b) => b[1]));
      const DT = /(?:最[高大]?[判決裁]|大審院)\D{0,6}((?:明治|大正|昭和|平成|令和)\d+年\d+月\d+日)/g;
      for (const p of probs()) {
        if (!p.big && !/^yb-/.test(p.id) && RONBUN.includes(p) && !inBunya.has(p.id)) bad.push(`${p.id}：目次の分野にない`);
        const t = JSON.stringify([p.m, p.secs, KAISETSU[p.id]]).replace(/\s/g, "");
        for (const m of t.matchAll(DT)) if (!dates.has(m[1])) bad.push(`${p.id}：判例 ${m[1]} が参考判例にない`);
        if (!KAISETSU[p.id]) bad.push(`${p.id}：解説がない（KAISETSU に3項目を足す）`);
      }
      let shown = 0;
      for (const [id, x] of Object.entries(KAISETSU)) {
        if (!probs().some((p) => p.id === id)) { bad.push(`解説 ${id}：問題がない`); continue; }
        if (x.length !== KAISETSU_HEAD.length || x.some((s) => typeof s !== "string" || s.length < 40)) bad.push(`解説 ${id}：3項目そろっていない`);
        writeCompare(id);
        const k = $app.querySelector(".kaisetsu"), last = [...$app.querySelectorAll(".cmp")].pop(), c = $app.querySelector(".cites");
        if (!k || k.querySelectorAll("dd").length !== KAISETSU_HEAD.length) { bad.push(`解説 ${id}：画面に出ない`); continue; }
        if (!(last.compareDocumentPosition(k) & 4) || (c && !(k.compareDocumentPosition(c) & 4))) bad.push(`解説 ${id}：模範答案の下・参考判例の上にない`);
        if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`解説 ${id}：横にはみ出す`);
        shown++;
      }
      showOffice(); return { bad, shown, n: probs().length };
    });
    if (r === null) ok("論文の解説のデータがないので、解説の検査はしない");
    else if (r.bad.length) ng(`論文の問題・解説: ${r.bad.slice(0, 12).join(" / ")}`);
    else ok(`論文${r.n}問が分野に入り、判例はすべて参考判例にあり、全${r.shown}問の解説が模範答案の下に出る`);
    await page.close();
  }
  // 参考判例（CITES）の引用の形（2026-11-23）：判例は一次資料で確かめ、裁判所・日付・事件番号・掲載誌を書く決まり。
  // 足すたびに手で見るだけだと欠けを見落とすので、欠けた項目があれば落とす。事件番号と裁判所ウェブサイトの URL は、
  // 大審院などサイトに載っていない・ページを確認できない判例だけ、note に「掲載なし」「確認できず」と理由を書けば省いてよい。
  // 同じ事件番号でも法廷がちがう判決はある（昭和36(オ)1378 は大法廷 民集19巻6号1600頁と第三小法廷 同1656頁。裁判所ウェブサイト 53752・53753 で確認）ので、重なりは落とさない。
  // 学習の改善（kaizen-js）：自信度・答案構成ドリル・論点あて・まちがいを知らせる が動くこと
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`学習の改善: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      const bad = [], w = (ms) => new Promise((res) => setTimeout(res, ms));
      const ERA = /^(明治|大正|昭和|平成|令和)(元|\d+)年\d+月\d+日$/;
      for (const c of CITES) {
        const name = c.name || "(名前なし)", off = /掲載なし|確認できず/.test(c.note || "");  // 省くときは note に理由を書く（黙って空にしない）
        if (!ERA.test(c.date || "")) bad.push(`判例「${name}」：日付の形`);
        for (const k of ["name", "court", "form", "report"]) if (!String(c[k] || "").trim()) bad.push(`判例「${name}」：${k} が空`);
        if (!off && !/^(明治|大正|昭和|平成|令和)(元|\d+)年\(.+\)第\d+号(等)?$/.test(c.no || "")) bad.push(`判例「${name}」：事件番号の形（${c.no}）`);
        if (!off && !/^https:\/\/www\.courts\.go\.jp\//.test(c.url || "")) bad.push(`判例「${name}」：裁判所ウェブサイトの URL がない`);
      }
      if (typeof kzDrill !== "function" || typeof kzRonten !== "function") { bad.push("kaizen-js が無い（答案構成ドリル・論点あて）"); return bad; }
      startDrill(); await w(50);
      if (!document.querySelector(".kzConf")) bad.push("復習ドリルに手ごたえのボタンが出ない");
      document.querySelector('.kzConf [data-c="2"]').click();
      const q = quiz.q; quiz.pick((q.a + 1) % (q.t === "ox" ? 2 : q.c.length)); await w(50);
      if (!document.querySelector("#msg .kzNote.hc")) bad.push("自信ありでまちがえても知らせが出ない");
      if (!document.querySelector("#msg .kzRep a[href^='https://docs.google.com/forms/']")) bad.push("答え合わせに「まちがいを知らせる」が出ない");
      document.getElementById("next").click(); await w(50);
      document.querySelector('.kzConf [data-c="0"]').click();
      const q2 = quiz.q; quiz.pick(q2.a); await w(50);
      if (S.srs[q2.id].box !== -1 || S.srs[q2.id].due !== today() + 1) bad.push("勘で当たった問題が、あしたの復習に回らない");
      showRonbun(); await w(80);
      if (!document.getElementById("kzEntry")) bad.push("論文の画面に答案構成ドリルの入口がない");
      kzDrill(null); await w(30);
      for (let n = 0; n < 4; n++) { document.querySelector(`.kzParts button[data-i="${n}"]`).click(); await w(5); }
      const id = Object.keys(S.kz.drill)[0];
      if (S.kz.drill[id] !== 1) bad.push("答案構成ドリルの段1を終えても記録されない");
      if (document.documentElement.scrollWidth > innerWidth + 1) bad.push("答案構成ドリルが横にはみ出す");
      kzRonten(); await w(30);
      const kams = [];
      for (let i = 0; i < 10 && document.querySelector(".choices"); i++) { kams.push(document.querySelector(".qhead .tag").textContent); quiz.pick(quiz.q.a); await w(5); document.getElementById("next").click(); await w(5); }
      if (kams.some((k, i) => i && k === kams[i - 1])) bad.push(`論点あてで同じ科目が続く（${kams.join(",")}）`);
      if (typeof gyExamOpen === "function") { const keep = S.gyExam; gyExamOpen(true); await w(30); if (document.querySelector(".kzConf")) bad.push("模試に手ごたえのボタンが出る"); S.gyExam = keep; }
      for (const b of document.querySelectorAll(".kzConf button, .kzEntry button")) if (b.getBoundingClientRect().height < 44) bad.push("押す所が 44px より低い");
      showOffice(); return bad;
    });
    if (r.length) ng(`参考判例の引用・学習の改善: ${[...new Set(r)].slice(0, 12).join(" / ")}`);
    else ok("参考判例はすべて裁判所・日付・事件番号・掲載誌がそろい、自信度・答案構成ドリル・論点あて・まちがいを知らせる が動く");
    await page.close();
  }
  // 択一の答えと解説が食い違わないこと（2026-11-05）。毎日問題を足すので、手で見落としても CI で止める。
  // 1) 形：選択肢2つ以上・空や重複なし・正解の番号が範囲内・肢ごとの解説の数＝選択肢の数・id の重複なし
  // 2) 「正解です」で始まる解説は正解の肢だけ。「正しいものはどれか」で正解でない肢の解説が「正しい」で始まる（逆も）ものはだめ
  // 3) 組合せ（ア・ウ など）：答えの組と問いの向き（正しい／誤り）から決まる記述ごとの正誤と、解説・詳しい解説の「アは誤り」などが合うこと
  //    （画面の「肢ごとの正誤」は答えから○×を付け、理由は解説から取るので、食い違うと○なのに理由が「誤り」になる）
  // 4) 個数問題：正解の解説の「ア○ イ×…」の数と答え（一つ〜五つ）が合うこと
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`答えの点検: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const lists = [], seen = new Set(), names = new Set();
      for (const sc of document.scripts) for (const m of sc.textContent.matchAll(/(?:^|[;\n]\s*)(?:const|let|var)\s+([A-Z][A-Z0-9_]+)\s*=/g)) names.add(m[1]);
      const walk = (v, path, depth) => { if (!v || typeof v !== "object" || seen.has(v) || depth > 4) return; seen.add(v);
        if (Array.isArray(v)) { const qs = v.filter((x) => x && typeof x === "object" && Array.isArray(x.c) && "a" in x && !seen.has(x)); if (qs.length) { qs.forEach((x) => seen.add(x)); lists.push([path, qs]); }
          v.forEach((x, i) => { if (x && typeof x === "object" && !Array.isArray(x.c)) walk(x, `${path}[${i}]`, depth + 1); }); }
        else for (const k of Object.keys(v)) walk(v[k], `${path}.${k}`, depth + 1); };
      for (const n of names) { let v; try { v = (0, eval)(n); } catch { continue; } walk(v, n, 0); }
      const NEG = /誤っている|誤りである|妥当でない|正しくない|適切でない|不適当な|不適切な/;
      const LAB = /^[ア-オ](?:[ 　・と]?[ア-オ])+$/, NUM = { "一つ": 1, "二つ": 2, "三つ": 3, "四つ": 4, "五つ": 5 };
      const ASSERT = /([ア-オ](?:[・と][ア-オ])*)(?:は|が|も|とも)(?:、)?(?:ともに|いずれも|どちらも)?(妥当でない|正しくない|適切でない|誤り|誤って|誤った|妥当|正しい|適切)/g;
      const bad = [], ids = new Map(); let n = 0;
      for (const [src, qs] of lists) for (const q of qs) {
        n++; const id = q.id || src, P = (m) => bad.push(`${id}：${m}`), c = q.c, lead = String(q.q || "").split("\n")[0], neg = NEG.test(lead);
        if (q.id) { if (ids.has(q.id)) P(`id が ${ids.get(q.id)} と重複`); else ids.set(q.id, src); }
        if (c.length < 2) P("選択肢が2つ未満");
        if (c.some((x) => typeof x !== "string" || !x.trim())) P("空の選択肢がある");
        else if (new Set(c.map((x) => x.trim())).size !== c.length) P("同じ選択肢が2つある");
        if (!Number.isInteger(q.a) || q.a < 0 || q.a >= c.length) { P(`正解の番号が範囲外（a=${q.a}）`); continue; }
        const ex = Array.isArray(q.ex) ? q.ex.map(String) : null;
        if (ex) {
          if (ex.length !== c.length) P(`肢ごとの解説の数（${ex.length}）と選択肢の数（${c.length}）が違う`);
          ex.forEach((e, i) => { if (i !== q.a && /^正解/.test(e)) P(`正解でない肢${i + 1}の解説が「正解」で始まる`); });
          if (/どれか|選べ/.test(lead)) ex.forEach((e, i) => {
            const says = /^(正しい|妥当です|適切です)/.test(e) ? true : /^(誤り|誤っ|妥当でない|正しくない|適切でない|不適切)/.test(e) ? false : null;
            if (says !== null && says !== ((i === q.a) !== neg)) P(`肢${i + 1}の解説「${e.slice(0, 20)}…」が、答え（${q.a + 1}）と問いの向き（${neg ? "誤り" : "正しい"}を選ぶ）に合わない`); });
          if (c.every((x) => x in NUM) && /いくつ/.test(lead)) {
            const e = ex[q.a] || "", o = (e.match(/[ア-オ]○/g) || []).length, x = (e.match(/[ア-オ]×/g) || []).length;
            if (o + x >= 3 && (neg ? x : o) !== NUM[c[q.a]]) P(`個数問題：正解の解説は○${o}・×${x}なのに答えが「${c[q.a]}」`);
          }
        }
        if (c.every((t) => LAB.test(t.trim()))) {
          const set = c[q.a].match(/[ア-オ]/g), truth = (k) => set.includes(k) !== neg, off = new Set();
          for (const t of [...(ex || [String(q.ex || "")]), ...(q.d || []).map((r) => [].concat(r).join(" "))])
            for (const m of t.matchAll(ASSERT)) { const pos = /^(妥当|正しい|適切)$/.test(m[2]);
              for (const k of m[1].match(/[ア-オ]/g)) if (truth(k) !== pos) off.add(`答えからは${k}が${truth(k) ? "正しい" : "誤り"}なのに解説は「${m[0]}」`); }
          if (off.size) P(`組合せ（答え「${c[q.a]}」）：${[...off].join(" / ")}`);
        }
      }
      return { n, lists: lists.length, bad };
    });
    if (r.n < 100) ng(`択一の問題が見つからない（${r.n}問）。check.mjs の探し方を見直す`);
    else if (r.bad.length) ng(`択一の答えと解説が食い違う（${r.n}問中 ${r.bad.length}件）: ${r.bad.slice(0, 15).join(" / ")}`);
    else ok(`択一${r.n}問（${r.lists}か所）の答え・選択肢・解説が食い違っていない`);
    await page.close();
  }
  // 画面の色（深緑・紙）：どちらでも文字が背景に埋もれないこと（WCAG の 4.5:1、大きな字は 3:1）。2026-11-05「紙」を追加。
  // 色を変数（var(--chalk) など）でなく直に書くと、片方の色で読めなくなるので落とす。選んだ色は読み込み直しても残ること
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`画面の色: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const hasTheme = await page.evaluate(() => typeof setTheme === "function");
    if (!hasTheme) ok("画面の色の切り替えがない版なので確かめない");
    else for (const th of ["dark", "paper"]) {
      await page.evaluate((t) => localStorage.setItem("tenbin-theme", t), th);
      await page.reload({ waitUntil: "load" }); await page.waitForTimeout(1500);
      const r = await page.evaluate(async () => {
        const tick = () => new Promise((res) => setTimeout(res, 50));
        const parse = (c) => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };
        const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const blend = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1);
        const bgOf = (el) => { const L = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { L.push(c); if (c[3] >= 1) break; } }
          let b = parse(getComputedStyle(document.body).backgroundColor) || [255, 255, 255, 1]; for (let i = L.length - 1; i >= 0; i--) b = blend(L[i], b); return b; };
        const screens = [["目次", () => { showOffice(); document.querySelectorAll("#app details").forEach((d) => d.open = true); }], ["論文式", () => showRonbun()],
          ["学習の記録", () => typeof showRecord === "function" && showRecord()],
          ["学び方の根拠", () => typeof showKonkyo === "function" && showKonkyo()],
          ["択一の解説", () => { const c = XM_LIST[0]; xmRun(c, { deck: [c.qs[0]], i: 0, right: 0, title: "検査" }); $app.querySelectorAll(".choices button")[1].click(); }],
          ["行政書士の模試", () => { if (typeof gyExamOpen !== "function") return; const k = S.gyExam; gyExamOpen(true); gyExamPause(); S.gyExam = k; }]];
        const out = [], theme = document.documentElement.dataset.theme || "dark";
        for (const [name, go] of screens) {
          try { go(); } catch (e) { out.push(`${name}: ${e.message}`); continue; } await tick();
          const w = document.createTreeWalker($app, NodeFilter.SHOW_TEXT), seen = new Set();
          while (w.nextNode()) { const el = w.currentNode.parentElement; if (!w.currentNode.textContent.trim() || !el.getClientRects().length || el.closest("button:disabled")) continue;
            const cs = getComputedStyle(el); if (cs.visibility === "hidden" || +cs.opacity < 0.5) continue; const fg0 = parse(cs.color); if (!fg0) continue;
            const bg = bgOf(el), fg = blend(fg0, bg), a = lum(fg), b = lum(bg), cr = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            const size = parseFloat(cs.fontSize), need = size >= 24 || (+cs.fontWeight >= 700 && size >= 18.66) ? 3 : 4.5;
            const key = `${el.tagName}.${el.className}`; if (cr < need && !seen.has(key)) { seen.add(key); out.push(`${name}の「${w.currentNode.textContent.trim().slice(0, 12)}」（${key}）が ${cr.toFixed(1)}:1`); } }
        }
        showOffice(); return { theme, out };
      });
      const want = th === "paper" ? "paper" : "dark";
      if (r.theme !== want) ng(`画面の色「${th}」を選んで読み込み直すと「${r.theme}」になる（選んだ色が残らない）`);
      else if (r.out.length) ng(`画面の色「${th === "paper" ? "紙" : "深緑"}」で読みにくい文字がある: ${r.out.slice(0, 10).join(" / ")}`);
      else ok(`画面の色「${th === "paper" ? "紙" : "深緑"}」で、目次・論文式・学習の記録・解説・模試の文字が読める濃さ`);
    }
    await page.close();
  }
  // 学び方の根拠（2026-11-05 satou「論文を参考にした部分は、その研究も引用したい」）：研究の一覧（showKonkyo）と機能のそばの「なぜこの形？」。
  // 書誌の欠け・DOI の形・どこからも開けない根拠・押しても開かない／閉じない・横にはみ出す・本体の作り直しで部品が抜けた、を落とす
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`学び方の根拠: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      if (typeof KONKYO === "undefined" || typeof showKonkyo !== "function") return null;
      const tick = () => new Promise((res) => setTimeout(res, 30)), out = [], seen = new Set();
      const wide = (n) => { const w = document.documentElement.scrollWidth - innerWidth; if (w > 0) out.push(`${n}で ${w}px はみ出す`); };
      for (const x of KONKYO) for (const f of x.refs) {
        for (const k of ["a", "y", "t", "j", "v", "p", "doi", "k"]) if (!f[k]) out.push(`${x.id} の書誌に ${k} がない`);
        if (!/^10\.\d{4,9}\/\S+$/.test(f.doi || "")) out.push(`${x.id} の DOI の形がおかしい: ${f.doi}`);
        if (!KONKYO_KIND[f.k]) out.push(`${x.id} の確かさの札 ${f.k} がない`);
      }
      const press = async (n) => { const bs = [...$app.querySelectorAll(".kjb")]; if (!bs.length) { out.push(`${n}に「なぜこの形？」がない`); return; }
        for (const b of bs) { b.click(); await tick(); const d = document.getElementById(b.getAttribute("aria-controls"));
          if (!d || d.hidden || !d.getClientRects().length) out.push(`${n}：押しても開かない`); b.dataset.ids.split(",").forEach((i) => seen.add(i)); wide(`${n}で開いたとき`);
          b.click(); await tick(); if (d && !d.hidden) out.push(`${n}：閉じない`); } };
      try {
        showOffice(); await tick(); await press("目次の今日の学習");
        showBunya(); await tick();  // 新人研修は「分野で学ぶ」の先頭（2026-11-29 「そのほか」を整理）
        $app.querySelectorAll("details").forEach((d) => d.open = true); await tick(); await press("分野で学ぶ（新人研修）");
        showSonota(); await tick();  // 研究の一覧の入口は「このアプリについて」の画面
        $app.querySelectorAll("details").forEach((d) => d.open = true); await tick();
        const all = $app.querySelector(".kjabout .kjall"); if (!all) out.push("「このアプリについて」に研究の一覧を開くボタンがない");
        else { all.click(); await tick(); if ($app.querySelectorAll(".kjitem").length !== KONKYO.length) out.push("研究の一覧の数が合わない"); }
        if (typeof showRecord === "function") { showRecord(); await tick(); await press("学習の記録"); }
        const c = XM_LIST[0]; xmRun(c, { deck: [c.qs[0]], i: 0, right: 0, title: "検査" }); await tick(); $app.querySelectorAll(".choices button")[1].click(); await tick(); await press("択一の解説");
        if ($app.querySelector(".kjbox .kjall")) out.push("解いている途中の解説に、一覧へ移るボタンがある（解いている問題から離れてしまう）");
        showGyosei(); await tick(); await press("行政書士の画面"); if ($app.querySelectorAll(".kjb").length > 1) out.push("行政書士の画面に「なぜこの形？」が2つ以上");
        showOffice(); await tick(); const b0 = $app.querySelector(".kjb"); b0.click(); await tick(); document.getElementById(b0.getAttribute("aria-controls")).querySelector(".kjall").click(); await tick();
        if (!document.activeElement || !document.activeElement.id.startsWith("kj-")) out.push("「なぜこの形？」から一覧の該当の項目に移らない");
      } catch (e) { out.push(e.message); }
      for (const x of KONKYO) if (!seen.has(x.id)) out.push(`根拠「${x.title}」がどの「なぜこの形？」からも開けない`);
      showOffice(); return { out, n: KONKYO.length, refs: new Set(KONKYO.flatMap((x) => x.refs.map((f) => f.doi))).size };
    });
    if (r === null) ng("学び方の根拠（KONKYO・showKonkyo）が本体にない。本体を作り直したときに部品 konkyo.js が抜けた（apply_konkyo.py で入れ直す）");
    else if (r.out.length) ng(`学び方の根拠: ${r.out.slice(0, 12).join(" / ")}`);
    else ok(`学び方の根拠：${r.n}項目・研究${r.refs}本の書誌がそろい、どの「なぜこの形？」も開いて閉じる`);
    await page.close();
  }
  // 組合せ問題（ア〜オから2つ・ア〜ウの○×）は、ほかの択一と同じ見た目で出ること（2026-11-04 satou「2つ選択するタイプの問題の出題と解説が見づらい」）
  // 出題：「ア　…」の記述が1つずつ枠（.kmst li）に分かれる。解説：選択肢が組（ア・ウ など）なら、ほかの問題と同じ「肢ごとの正誤」（.kmw li）が記述の数だけ出て、全部に記述の文と ○× が付く（2026-11-04 satou「組合せ問題だけ解答に問題文が書かれていない」）。
  // 新しい試験や問題の形を足して、この表示から漏れたら落とす。スマホ幅で横にはみ出さないことも確かめる
  for (const vp of [{ name: "スマホ", width: 390, height: 844, all: true }, { name: "PC", width: 1280, height: 800, all: false }]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    page.on("pageerror", (e) => errors.push(`組合せ問題（${vp.name}）: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async (all) => {
      if (typeof XM_LIST === "undefined" || typeof GY_ALL === "undefined") return null;
      const tick = () => new Promise((res) => setTimeout(res, 0));
      const nSt = (q) => { const L = (q.q || "").split("\n").map((s) => s.trim()).filter(Boolean); let n = 0; for (let i = L.length - 1; i >= 0 && /^[ア-オ][　 ]/.test(L[i]); i--) n++; return n >= 3 ? n : 0; };
      const isLab = (t) => /^[ア-オ](?:[ 　・と]?[ア-オ])+$|^(?:[ア-オ][○×][ 　・]*){2,}$/.test(t.trim());
      // 文で答える形を確かめる（自動テストでは何も選んでいなければ「番号で答える」から始まるので、ここで「文で答える」にする）
      // その前に：自動テストで何も選んでいなければ番号の選択肢が見えていること（ほかの部品のテストが .choices button を押して止まらないように・2026-11-06）
      const pre = [];
      { try { localStorage.removeItem("tenbin.kmPick"); } catch (e) {}
        const c0 = XM_LIST.find((c) => c.qs.some((q) => nSt(q) && isLab(q.c[q.a] || "")));
        if (c0) { xmRun(c0, { deck: [c0.qs.find((q) => nSt(q) && isLab(q.c[q.a] || ""))], i: 0, right: 0, title: "検査" }); await tick();
          const ch = $app.querySelector(".choices"); if (!ch || ch.classList.contains("kmhide") || !ch.offsetHeight) pre.push("自動テストで組合せの番号の選択肢が隠れる（ほかのテストが押せずに止まる）"); } }
      try { localStorage.setItem("tenbin.kmPick", "st"); } catch (e) {}
      let jobs = [...XM_LIST.flatMap((c) => c.qs.filter(nSt).map((q) => [q, () => xmRun(c, { deck: [q], i: 0, right: 0, title: "検査" })])),
        ...GY_ALL.filter((q) => gyKind(q) === "go" && nSt(q)).map((q) => [q, () => gyRun({ deck: [q], i: 0, right: 0, title: "検査" })])];
      if (!all) jobs = jobs.filter((_, i) => i % 25 === 0);
      const bad = [...pre];
      for (const [q, go] of jobs) {
        go(); await tick();
        const st = $app.querySelectorAll(".kmst li").length, lab = isLab(q.c[q.a] || "");
        // 答え方：組の選択肢なら、ア〜オの文を押して答えられる（2026-11-05 satou「ほかの問題と同様に、文章を選択するような形に」）。正解の組の文を押すと正解になること
        const ol = $app.querySelector("ol.kmst[data-kp]"), btns = [...$app.querySelectorAll(".choices button")];
        if (lab && st === nSt(q)) {
          const t = (btns[q.a].querySelector("span:not(.key)") || {}).textContent || "";
          if (!ol) bad.push(`${q.id}：文を押して答えられない`);
          else if (!$app.querySelector(".choices").classList.contains("kmhide")) bad.push(`${q.id}：文で答えるときに番号の選択肢が隠れていない`);
          else {
            try {
              if (ol.dataset.kp === "set") [...t.matchAll(/[ア-オ]/g)].forEach((m) => ol.querySelector(`li[data-k="${m[0]}"]`).click());
              else [...t.matchAll(/([ア-オ])([○×])/g)].forEach((m) => ol.querySelector(`li[data-k="${m[1]}"] .kmox button[data-v="${m[2] === "○" ? 1 : 0}"]`).click());
            } catch (e) { bad.push(`${q.id}：文を押せない（${e.message}）`); }
            await tick(); await tick();
            // わかりやすさ（2026-11-06 satou「やはり組み合わせ問題の表示がわかりづらい」）：
            //  答え方の説明は記述の上・選べる組合せの札は選択肢の数だけ・そろっても勝手に答えず「この組合せで答える」で答える・答えたら正解の組の記述に緑の枠
            const top = ol.previousElementSibling, chips = $app.querySelectorAll(".kmchips li"), goB = $app.querySelector(".kmgo");
            if (!top || !top.classList.contains("kmtop") || !/答え方/.test(top.textContent)) bad.push(`${q.id}：答え方の説明が記述の上にない`);
            else if (chips.length !== btns.length) bad.push(`${q.id}：選べる組合せの札が選択肢の数と合わない（${chips.length}/${btns.length}）`);
            else if (quiz.answered) bad.push(`${q.id}：文を選んだだけで答えてしまう（答えるボタンを待たない）`);
            else if (!goB || goB.disabled || !$app.querySelector(".kmchips li.hit")) bad.push(`${q.id}：正解の組を選んでも「答える」ボタンが押せない・札が光らない`);
            else {
              goB.click(); await tick(); await tick();
              if (!quiz.answered || !btns[q.a].classList.contains("right") || $app.querySelector(".choices button.wrong")) bad.push(`${q.id}：正解の組の文を選んで答えても正解にならない`);
              else if (ol.dataset.kp === "set" && ol.querySelectorAll("li.kmr").length !== [...t.matchAll(/[ア-オ]/g)].length) bad.push(`${q.id}：答えたあと、正解の組の記述に印が付かない`);
            }
          }
        }
        if (!quiz.answered) btns[0].click();
        await tick(); await tick();
        const w = [...$app.querySelectorAll(".kmw li")];
        if (st !== nSt(q)) bad.push(`${q.id}：記述が枠に分かれていない（${st}/${nSt(q)}）`);
        else if (lab && (w.length !== st || w.some((li) => !li.querySelector(".gytf") || !(li.querySelector(".gyct") || {}).textContent))) bad.push(`${q.id}：解説の肢ごとの正誤に、記述の文と○×が出ない（${w.length}/${st}）`);
        if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`${q.id}：横にはみ出す`);
        if (bad.length > 10) break;
      }
      // 間違えたときの答え合わせ（2026-11-06 satou「解答部分を見やすく」）：結果の見出しの番号に組（ア・ウ など）が添えられ、
      // 肢ごとの正誤で、判断を間違えた記述（選んだが違う・選ぶべきだった・○×が違う）だけに赤の印（.kmng）が付き、その数が「間違えた記述」と合うこと
      let nWrong = 0;
      for (const [q, go] of jobs) {
        if (bad.length > 10 || !isLab(q.c[q.a] || "")) continue;
        go(); await tick();
        const btns = [...$app.querySelectorAll(".choices button")], wi = q.a === 0 ? 1 : 0;
        const lab = (i) => ((btns[i].querySelector("span:not(.key)") || {}).textContent || "").trim();
        const A = lab(q.a), M = lab(wi);
        btns[wi].click(); await tick(); await tick(); nWrong++;
        const res = ($app.querySelector(".gyres") || {}).textContent || "";
        const ks = (t) => /[○×]/.test(t) ? Object.fromEntries([...t.matchAll(/([ア-オ])([○×])/g)].map((m) => [m[1], m[2]])) : Object.fromEntries([...t.matchAll(/[ア-オ]/g)].map((m) => [m[0], 1]));
        const a = ks(A), m = ks(M), all = new Set([...Object.keys(a), ...Object.keys(m)]);
        const diff = [...all].filter((k) => a[k] !== m[k]).length;
        if (!res.includes(`（${A}）`) && !res.includes(`（${A.replace(/　/g, " ")}）`)) bad.push(`${q.id}：結果の見出しに正解の組（${A}）が出ない`);
        else if ($app.querySelectorAll(".kmw li.kmng").length !== diff) bad.push(`${q.id}：間違えた記述の赤い印の数がおかしい（${$app.querySelectorAll(".kmw li.kmng").length}/${diff}）`);
      }
      showOffice(); return { n: jobs.length, nWrong, bad };
    }, vp.all);
    if (r === null) ok(`${vp.name}: 組合せ問題がないので確かめない`);
    else if (r.bad.length) ng(`${vp.name}: 組合せ問題の表示がおかしい（${r.n}問中）: ${r.bad.join(" / ")}`);
    else ok(`${vp.name}: 組合せ問題${r.n}問の記述が枠に分かれ、文を選び「答える」で答えられ、答え方の説明が記述の上にあり、解説の肢ごとの正誤に記述の文と○×が出る。間違えた${r.nWrong}問で結果に組が出て、間違えた記述に赤の印`);
    await page.close();
  }
  // 語群から選ぶ問題（行政書士の多肢選択式・社労士の選択式）で、語群の並びから答えが分からないこと（2026-11-05 satou「選択肢が順番に並んでいて答えを推測できてしまう」）。
  // 本試験の語群はばらばらの順（行政書士 令和7年度 問題41〜43）。データは正解をまとまりの先頭に書きがちなので、画面に出た順で確かめる。
  // 落とす並び：①データの順のまま ②正解の位置が等間隔（1・5・9・13 など） ③正解が続きの位置に固まる ④同じ試験の3問以上で正解の位置が同じ
  // ⑤練習と模試で語群の番号が違う ⑥開き直すと並びが変わる ⑦正解の語が語群にない・同じ語が二つある。新しい問題・試験を足して漏れたら落とす
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`語群の並び: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      const tick = () => new Promise((res) => setTimeout(res, 0)), sets = [];
      const shown = (sel) => [...$app.querySelectorAll(sel)].map((li) => li.textContent.replace(/^[①-⑳]/, "").trim());
      if (typeof GY_ALL !== "undefined") {
        const qs = GY_ALL.filter((q) => gyKind(q) === "tashi"), items = [], keep = S.gyExam;
        for (const q of qs) {
          gyRun({ deck: [q], i: 0, right: 0, title: "検査" }); await tick(); const a = shown(".gywords li");
          gyRun({ deck: [q], i: 0, right: 0, title: "検査" }); await tick(); const a2 = shown(".gywords li");
          S.gyExam = { ids: [q.id], cur: 0, ans: {}, perm: {}, flag: {}, t0: 0, used: 0, back: "" }; gyExamQ(); await tick(); const b = shown(".gywords li");
          items.push({ id: q.id, data: q.words, ans: q.ans.map((i) => q.words[i]), views: [["練習", a], ["練習（開き直し）", a2], ["模試", b]] });
        }
        S.gyExam = keep; if (typeof gyExamPause === "function") gyExamPause();
        sets.push(["行政書士 多肢選択式", items]);
      }
      if (typeof SR_SEN !== "undefined") {
        const items = [];
        for (const q of SR_SEN) { srPractice({ key: "sharoshi" }, [q], 0, "検査"); await tick(); const a = shown(".srwords li");
          srPractice({ key: "sharoshi" }, [q], 0, "検査"); await tick();
          items.push({ id: q.id, data: [...q.ans, ...q.w], ans: q.ans, views: [["練習", a], ["練習（開き直し）", shown(".srwords li")]] }); }
        if (typeof srPause === "function") srPause();
        sets.push(["社労士 選択式", items]);
      }
      showOffice(); return sets;
    });
    for (const [name, items] of r) {
      const bad = [], seen = {};
      for (const it of items) {
        const [[, v0]] = it.views, p = it.ans.map((w) => v0.indexOf(w)), k = p.length;
        if (new Set(it.data).size !== it.data.length) bad.push(`${it.id}：語群に同じ語が二つある`);
        if (p.includes(-1)) { bad.push(`${it.id}：正解の語が語群に出ていない`); continue; }
        const diff = it.views.find(([, v]) => v.join("|") !== v0.join("|"));
        if (diff) bad.push(`${it.id}：「${it.views[0][0]}」と「${diff[0]}」で語群の順が違う`);
        const raw = it.views.find(([, v]) => v.join("|") === it.data.join("|"));
        if (raw) bad.push(`${it.id}：「${raw[0]}」の語群がデータの順のまま`);
        const g = p.slice(1).map((x, i) => x - p[i]);
        if (k >= 3 && g.every((d) => d === g[0])) bad.push(`${it.id}：正解の位置が等間隔（${p.map((x) => x + 1).join("・")}）`);
        if (Math.max(...p) - Math.min(...p) <= k) bad.push(`${it.id}：正解が続きの位置に固まる（${p.map((x) => x + 1).join("・")}）`);
        const key = p.join(","); (seen[key] = seen[key] || []).push(it.id);
      }
      for (const [key, ids] of Object.entries(seen)) if (ids.length >= 3) bad.push(`${ids.length}問で正解の位置が同じ（${key.split(",").map((x) => +x + 1).join("・")}：${ids.slice(0, 5).join("・")}）`);
      if (!items.length) ok(`${name}: 問題がないので確かめない`);
      else if (bad.length) ng(`${name}の語群から答えが推測できる（${items.length}問中）: ${bad.slice(0, 12).join(" / ")}`);
      else ok(`${name}${items.length}問の語群は、正解の位置が規則的でなく、どの画面でも同じ番号`);
    }
    if (!r.length) ok("語群から選ぶ問題がないので確かめない");
    await page.close();
  }
  // 解説の「肢ごとの正誤」は、どの形式でも「肢の文＝太字・理由＝細字」でそろうこと（2026-11-05 satou「組み合わせ問題以外では、問題文を太字、解説を細字としています。これに合わせるように」）
  // 形式：ほかの試験の択一・組合せ、行政書士の5肢択一・組合せ（練習）、行政書士の模試の見直し。どれかで肢の文が出ない・太さがちがえば落とす
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`解説の文字の太さ: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      if (typeof XM_LIST === "undefined" || typeof GY_ALL === "undefined") return null;
      const tick = () => new Promise((res) => setTimeout(res, 0)), out = [];
      const look = async (name, go, answer = true) => {
        go(); await tick(); if (answer) { $app.querySelector(".choices button").click(); await tick(); }
        await tick();
        const li = [...$app.querySelectorAll(".gyex li")].find((l) => l.offsetParent);
        if (!li) { await new Promise((res) => requestAnimationFrame(() => res()));
          // 2026-11-29 から、答え合わせの理由は各選択肢のすぐ下（.chwhy）に出す。肢の文は選択肢そのもので、理由だけを細字で出す
          const w = [...$app.querySelectorAll(".chwhy > p.gycx")].find((x) => x.offsetParent);
          out.push([name, w ? `選択肢/${getComputedStyle(w).fontWeight}` : "肢ごとの正誤が出ない"]); return; }
        const t = li.querySelector(":scope > p.gyct"), x = li.querySelector(":scope > p.gycx");
        if (!t || !t.textContent.trim()) { out.push([name, "肢の文が出ない"]); return; }
        out.push([name, `${getComputedStyle(t).fontWeight}/${x ? getComputedStyle(x).fontWeight : "なし"}`]);
      };
      const isK = (q) => /\n[ア-オ][　 ]/.test(q.q || "") && /組合せ/.test(q.q || "");
      for (const c of XM_LIST) {
        const n = c.qs.find((q) => !isK(q) && !q.tfq && (q.c || []).length >= 4), k = c.qs.find(isK);
        if (n) await look(`${c.name}の択一`, () => xmRun(c, { deck: [n], i: 0, right: 0, title: "検査" }));
        if (k) await look(`${c.name}の組合せ`, () => xmRun(c, { deck: [k], i: 0, right: 0, title: "検査" }));
      }
      const gn = GY_ALL.find((q) => gyKind(q) === "go" && !gyKumi(q)), gk = GY_ALL.find((q) => gyKind(q) === "go" && gyKumi(q) && isK(q));
      await look("行政書士の5肢択一", () => gyRun({ deck: [gn], i: 0, right: 0, title: "検査" }));
      if (gk) await look("行政書士の組合せ", () => gyRun({ deck: [gk], i: 0, right: 0, title: "検査" }));
      const keep = S.gyExam;
      for (const [name, q] of [["行政書士の模試の見直し（択一）", gn], ["行政書士の模試の見直し（組合せ）", gk]]) {
        if (!q) continue;
        S.gyExam = { ids: [q.id], perm: { [q.id]: [0, 1, 2, 3, 4] }, ans: { [q.id]: 0 }, flag: {}, kp: {}, used: 0, cur: 0, step: "done", day: "" };
        await look(name, () => gyExamReview(0, false), false);
      }
      S.gyExam = keep; if (typeof gyExamPause === "function") gyExamPause(); showOffice(); return out;
    });
    if (r === null) ok("択一の問題がないので解説の文字の太さは確かめない");
    else {
      const bad = r.filter(([, v]) => !/^(700|bold|選択肢)\/(400|normal|なし)$/.test(v));
      if (bad.length) ng(`解説の肢ごとの正誤で、肢の文が太字・理由が細字になっていない形式がある: ${bad.map(([n, v]) => `${n}（${v}）`).join(" / ")}`);
      else ok(`解説の肢ごとの正誤は、${r.length}の形式すべてで肢の文が太字・理由が細字`);
    }
    await page.close();
  }
  // 「くわしい解説」は答え合わせで肢ごとの正誤（肢の文と理由）より下に出て、間違えたら「ひっかけ所」、正解なら「関連知識」が先頭に来ること
  // （2026-11-05 satou「くわしい解説が先に来てしまうとわかりづらい」。v129 で結果のすぐ下へ移したのを v135 で戻した。上へ移す変更が入ったら落とす）
  // 新しい試験や形式を足して、解説が出ない・肢ごとの正誤より上に来る・並びが違えば落とす。択一は全部、間違い（1番目）と正解の両方で確かめる
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`くわしい解説: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    const r = await page.evaluate(async () => {
      if (typeof XM_LIST === "undefined" || typeof GY_ALL === "undefined") return null;
      const tick = () => new Promise((res) => setTimeout(res, 0)), bad = []; let n = 0;
      const jobs = [...XM_LIST.flatMap((c) => c.qs.map((q) => [q, () => xmRun(c, { deck: [q], i: 0, right: 0, title: "検査" })])),
        ...GY_ALL.filter((q) => gyKind(q) !== "kiji").map((q) => [q, () => gyRun({ deck: [q], i: 0, right: 0, title: "検査" })])];
      for (const [q, go] of jobs) for (const last of [false, true]) {
        go(); await tick();
        const bs = [...$app.querySelectorAll(".choices button")]; if (!bs.length) continue;
        n++; bs[last ? bs.length - 1 : 0].click(); await tick(); await tick();
        const det = $app.querySelector(".gydet"), res = $app.querySelector(".gyres"), ex = $app.querySelector(".gyexw");
        if (!det) { bad.push(`${q.id}：くわしい解説が出ない`); continue; }
        const ok = res && res.classList.contains("ok"), heads = [...det.querySelectorAll("li.dtc > b")].map((b) => b.textContent);
        const key = ok ? /^関連知識$/ : /^(?:ひっかけ所|落としやすい点)$/;
        if (!det.dataset.dt || (ex && !(det.compareDocumentPosition(ex) & 2))) bad.push(`${q.id}：くわしい解説が肢ごとの正誤より上にある（または並べ替えの部品が効いていない）`);
        else if (heads.some((h) => (ok ? /^関連知識$/ : /^(?:ひっかけ所|落としやすい点)$/).test(h)) && !key.test(heads[0] || "")) bad.push(`${q.id}：${ok ? "正解" : "不正解"}なのに先頭が「${heads[0]}」`);
        if (bad.length > 10) break;
      }
      showOffice(); return { n, bad };
    });
    if (r === null) ok("択一の問題がないので、くわしい解説の位置は確かめない");
    else if (r.bad.length) ng(`くわしい解説の位置・並びがおかしい（${r.n}回中）: ${r.bad.join(" / ")}`);
    else ok(`くわしい解説は、択一${r.n}回の答え合わせすべてで肢ごとの正誤の下に出て、正誤に合わせて並ぶ`);
    await page.close();
  }
  // 解答からすぐ条文を見られること（2026-11-05 satou「解答と条文が離れた位置に置かれていますが、解答からすぐに条文がみれるようにしたい」）。
  // 答え合わせ・見直し・論文の模範答案・研修の解説の中の「民法96条3項」などが押せて（button.jl）、押すとその場に条文が開き、もう一度押すと閉じる。
  // 落とすもの：①法令名つきで書いた条文で、アプリに本文があるのに押せないもの（すべての択一と論文で数える）
  // ②形式ごとに、押すと開かない・閉じない・横にはみ出す ③出題中の問題の文・選択肢に出る。新しい試験や画面を足して漏れたら落とす
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`条文を開く: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(1500);
    await page.evaluate(() => Promise.race([window.TENBIN_JOBUN, new Promise((r) => setTimeout(r, 10000))]));
    const r = await page.evaluate(async () => {
      if (typeof GY_JOBUN === "undefined" || typeof XM_LIST === "undefined") return null;
      const tick = () => new Promise((res) => setTimeout(res, 0)), bad = [], miss = [], forms = {};
      const laws = [...new Set(Object.keys(GY_JOBUN).map((k) => k.replace(/\d+条(?:の\d+)*$/, "")))].sort((a, b) => b.length - a.length);
      const RE = new RegExp(`(?<!旧|改正前の?)(${laws.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})第?(\\d+)条((?:の\\d+)*)`, "g");
      const SKIP = ".question, .choices > button, .kmst, .kmlead, .mine, .checks, .jobun, .jlbox, .cites, button, textarea, select, summary, a, h4, label";
      const look = async (name, id, full) => {
        await tick(); await tick();
        const f = forms[name] = forms[name] || { n: 0, open: 0 }; f.n++;
        if ($app.querySelector(".question button.jl, .choices > button button.jl, .kmst button.jl, .mine button.jl")) bad.push(`${name} ${id}：問題の文に出る`);
        const w = document.createTreeWalker($app, NodeFilter.SHOW_TEXT); let n;
        while ((n = w.nextNode())) { const el = n.parentElement; if (!el.closest(".msg, .cmp") || el.closest(SKIP)) continue;
          for (const m of n.nodeValue.matchAll(RE)) if (GY_JOBUN[m[1] + m[2] + "条" + (m[3] || "")] && miss.length < 30) miss.push(`${id}「${m[0]}」`); }
        const b = $app.querySelector("button.jl"); if (!b || !full) return;
        b.click(); await tick(); const box = document.getElementById(b.getAttribute("aria-controls") || "-");
        if (!box || !box.querySelector(".jbart")) bad.push(`${name} ${id}：押しても条文が開かない`); else f.open++;
        if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`${name} ${id}：開くと横にはみ出す`);
        b.click(); await tick(); if (b.getAttribute("aria-expanded") !== "false" || (box && box.isConnected)) bad.push(`${name} ${id}：閉じない`);
      };
      const every = (l, k) => l.filter((_, i) => i % k === 0);
      for (const q of GY_ALL) { const k = gyKind(q); gyRun({ deck: [q], i: 0, right: 0, title: "検査" }); await tick();
        if ($app.querySelector("button.jl")) bad.push(`${q.id}：出題中に出る`);
        if (k === "go") $app.querySelector(".choices button").click();
        else if (k === "tashi") { $app.querySelectorAll(".gysel select").forEach((s) => s.value = s.options[1].value); document.getElementById("gyCheck").click(); }
        else document.getElementById("gyShow").click();
        await look(`行政書士（${GY_KIND_NAME[k]}）`, q.id, true); }
      for (const c of XM_LIST) for (const q of c.qs) { xmRun(c, { deck: [q], i: 0, right: 0, title: "検査" }); await tick(); $app.querySelector(".choices button").click(); await look(c.short || c.key, q.id, true); }
      try { const keep = S.gyExam; S.gyExam = gyExamNew(); gyExamFinish(); for (const i of [0, 20, 40, 45, 50]) { gyExamReview(i); await look("行政書士の模試の見直し", i, true); } S.gyExam = keep; } catch (e) { bad.push("行政書士の模試の見直し：" + e.message); }
      for (const c of XM_LIST) { if (!(c.mocks || []).length) continue; try { xmOpen(c, c.mocks[0]); await tick(); if ($app.querySelector("button.jl")) bad.push(`${c.key}：模試の出題中に出る`); xmFinish(); for (const i of [0, 3]) { xmReview(i); await look("ほかの試験の模試の見直し", c.key + i, true); } } catch (e) { bad.push(`${c.key} の模試の見直し：` + e.message); } }
      if (typeof xmIv !== "undefined") clearInterval(xmIv); if (typeof gyExamIv !== "undefined") clearInterval(gyExamIv);
      for (const p of probs()) { writeCompare(p.id); $app.querySelectorAll("details.modeld").forEach((d) => d.open = true); await look("論文の模範答案", p.id, true); }
      for (const q of every(AREAS.flatMap((a) => a.qs), 3)) { drillQ({ deck: [q], i: 0, right: 0 }); await tick(); $app.querySelector(".choices button").click(); await look("研修・ドリル", q.id, true); }
      for (const [name, f] of Object.entries(forms)) if (f.open < f.n * 0.6) bad.push(`${name}：条文を開けた画面が少ない（${f.open}/${f.n}）`);
      showOffice(); return { bad, miss, forms };
    });
    if (r === null) ok("条文のデータがないので、条文を開く検査はしない");
    else {
      if (r.miss.length) ng(`解説に法令名つきで書いた条文が押せない（本文はある）: ${r.miss.slice(0, 15).join(" / ")}`);
      if (r.bad.length) ng(`解説から条文を開けない画面がある: ${r.bad.slice(0, 12).join(" / ")}`);
      if (!r.miss.length && !r.bad.length) ok(`解説の条文番号を押すとその場で条文が開く（${Object.entries(r.forms).map(([k, f]) => `${k} ${f.open}/${f.n}`).join("・")}）`);
    }
    await page.close();
  }
  // 本文が届く前に描いた「根拠条文（本文）」は仮の枠になり、届いたら本文に描き直されること
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (e) => errors.push(`条文の仮の枠: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    let release; const gate = new Promise((r) => { release = r; });
    await page.route(/jobun\.json/, async (r) => { await gate; await r.continue(); });
    await page.goto(url, { waitUntil: "load" });
    const before = await page.evaluate(() => { const id = Object.keys(GY_JB).find((k) => !k.startsWith("__")); const d = document.createElement("div"); d.id = "jbwait-test";
      d.innerHTML = gyJobun({ id }); (document.getElementById("app") || document.body).append(d); return { id, wait: !!d.querySelector("[data-jbwait]"), art: !!d.querySelector(".jbart") }; });
    release();
    const after = await page.evaluate(async () => { await Promise.race([window.TENBIN_JOBUN, new Promise((r) => setTimeout(r, 10000))]);
      const d = document.getElementById("jbwait-test"); return { wait: !!d.querySelector("[data-jbwait]"), art: !!d.querySelector(".jbart") }; });
    if (!before.wait || before.art) ng(`本文が届く前の「根拠条文（本文）」が仮の枠にならない（${before.id}）`);
    else if (after.wait || !after.art) ng(`本文が届いたあと「根拠条文（本文）」が描き直されない（${before.id}）`);
    else ok("本文が届く前の「根拠条文（本文）」は仮の枠で、届いたら本文に描き直される");
    await page.close();
  }
  // 画面を分ける（2026-11-23 satou「天秤の書も、画面を整理してください」。shared-workflows routines/ui-rules.md U10〜U12）：
  // ホームは「今日の学習」と行き先5つだけ。どの画面も、見えている見出し（h2）5つまで・スマホで3画面分まで・畳んだ中にさらに畳まない。
  // 画面ごとに URL の # が付き、その URL で開くとその画面が出て、「戻る」でホームへ戻る。新しい入口をホームに直に足したら落とす
  for (const vp of [{ name: "スマホ", width: 390, height: 844 }, { name: "PC", width: 1366, height: 768 }]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    page.on("pageerror", (e) => errors.push(`画面を分ける ${vp.name}: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    page.on("dialog", (d) => d.dismiss());
    const bad = [];
    const SCR = { "": "showOffice", bunya: "showBunya", shiken: "showShiken", kiroku: "showRecord", sagasu: "showSearch", sonota: "showSonota", hikkoshi: "showHikkoshi" };
    const measure = () => page.evaluate(() => { const a = document.getElementById("app"), vis = (e) => e.getClientRects().length > 0;
      return { h2: [...a.querySelectorAll("h2")].filter(vis).length, tall: document.documentElement.scrollHeight / innerHeight,
        nest: [...a.querySelectorAll("details details")].filter(vis).length, dest: a.querySelectorAll(":scope > nav.scrnav > button").length,
        hash: location.hash, head: (a.querySelector(":scope > .chapter-head") || {}).textContent || "",
        dupSet: [...a.querySelectorAll("[data-fs], [data-th]")].filter((e) => e.tagName === "BUTTON" && !e.closest("#uxwSet")).length,
        // 同じ言葉の見出し・入口が画面に2つ見えていないか（2026-11-29 「そのほか」の下に「このアプリについて」が2つ並んでいた）。
        // 見出し（.chapter-head・h2・h3・summary）と入口（ホームの行き先の題）を、括弧の中を除いて比べる。目次の外の #tenbin-foot・#tenbin-about も数える
        dupLabel: (() => { const norm = (t) => t.replace(/\s+/g, "").replace(/[▶›‹⚙：:]/g, "");
          // 閉じた折りたたみの中（見出しの札を除く）は見えていないので数えない
          const hid = (e) => { for (let d = e.closest("details:not([open])"); d; d = d.parentElement && d.parentElement.closest("details:not([open])")) { const s = d.querySelector(":scope > summary"); if (!s || !s.contains(e)) return true; } return false; };
          const seen = new Set(), dup = new Set();
          [...document.querySelectorAll("#app > .chapter-head, #app h2, #app h3, #app summary, #app nav.scrnav .ch-title, body > details > summary")].filter((e) => vis(e) && !hid(e)).forEach((e) => {
            const c = e.cloneNode(true); c.querySelectorAll("button, .kjb").forEach((b) => b.remove());
            // 括弧の外と中を別々の言葉として数える（「このアプリについて」と「ご利用の前に（このアプリについて）」も同じ言葉の重なり）
            const t = c.textContent, parts = [t.replace(/[（(][^）)]*[）)]/g, ""), ...[...t.matchAll(/[（(]([^）)]*)[）)]/g)].map((m) => m[1])].map(norm).filter((x) => x.length >= 2);
            new Set(parts).forEach((x) => (seen.has(x) ? dup : seen).add(x)); });
          return [...dup]; })() }; });
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); });
    for (const [h, fn] of Object.entries(SCR)) {
      await page.goto("about:blank"); await page.goto(url + (h ? "#" + h : ""), { waitUntil: "load" }); await page.waitForTimeout(900);
      const r = await measure(), name = h || "ホーム";
      if (!h && (r.dest < 3 || r.dest > 5)) bad.push(`ホームの行き先 ${r.dest}（3〜5）`);
      if (h && r.hash !== "#" + h) bad.push(`#${h} で開くと # が ${r.hash || "なし"}`);
      if (h && !r.head) bad.push(`#${h} で開いても画面が出ない`);
      if (r.h2 > 5) bad.push(`${name}: 見出し ${r.h2}（5まで）`);
      if (vp.width < 500 && r.tall > 3) bad.push(`${name}: 長さ 画面${r.tall.toFixed(1)}個分（3まで）`);
      if (r.nest) bad.push(`${name}: 畳んだ中にさらに畳む ${r.nest}`);
      // 文字の大きさ・画面の色を変える所は右上の「⚙ 設定」1つだけ（2026-11-29 感想「ホームで『設定』と『そのほか』がバラバラ」）
      if (r.dupLabel.length) bad.push(`${name}: 同じ見出しが2つ見えている（${r.dupLabel.join("・")}）`);
      if (r.dupSet) bad.push(`${name}: 「⚙ 設定」のほかにも文字の大きさ・画面の色を変える所がある（${r.dupSet}）`);
      if (h) { await page.goBack(); await page.waitForTimeout(400); const b = await measure();
        if (b.hash || b.dest < 3) bad.push(`#${h} から「戻る」でホームに戻らない（${b.hash} ${b.head.slice(0, 10)}）`); }
    }
    // ホームの入口を押すと画面が変わり、# が付く。行き先の画面で「目次にもどる」を押すと # が消える
    await page.goto("about:blank"); await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(900);
    for (const [id, h] of [["scrBunya", "bunya"], ["scrShiken", "shiken"], ["scrSonota", "sonota"]]) {
      await page.click("#" + id); await page.waitForTimeout(300);
      if ((await measure()).hash !== "#" + h) bad.push(`${id} を押しても # が ${h} にならない`);
      await page.click("#app #home"); await page.waitForTimeout(300);
      if ((await measure()).hash) bad.push(`${h} の「目次にもどる」で # が消えない`);
    }
    if (bad.length) ng(`${vp.name}: 画面の分け方（U10〜U12）と #: ${[...new Set(bad)].slice(0, 10).join(" / ")}`);
    else ok(`${vp.name}: ホームは行き先5つ、どの画面も見出し5つまで・3画面分まで・畳みは1段・同じ見出しは1つだけ、# で開けて「戻る」でホームへ`);
    await page.close();
  }
  // お気に入り：問題の画面の「☆」で入れると、ホームの「お気に入り」に並び、✕で外れる。今日の学習のボタンは①から始まると書いてある
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), bad = [];
    await page.goto(url, { waitUntil: "load" }); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("tenbin-onboard", "1"); });
    await page.goto("about:blank"); await page.goto(url, { waitUntil: "load" }); await page.waitForTimeout(900);
    if (!(await page.locator(".favsec").count())) bad.push("ホームに「お気に入り」が無い");
    if (await page.locator(".favsec .favrow").count()) bad.push("入れる前から並んでいる");
    if (!(await page.locator("#startToday + p.note").count())) bad.push("「今日の学習を始める」が①から始まる説明が無い");
    const id = await page.evaluate(() => { const b = document.querySelector("[data-write]"); return b && b.dataset.write; });
    if (!id) bad.push("開ける論文の問題が見つからない");
    else {
      await page.evaluate(i => startWrite(i), id); await page.waitForTimeout(300);
      if (!(await page.locator("#favBtn").count())) bad.push("問題の画面に☆が無い");
      else {
        await page.click("#favBtn");
        if ((await page.getAttribute("#favBtn", "aria-pressed")) !== "true") bad.push("☆を押しても入らない");
        await page.evaluate(() => showOffice()); await page.waitForTimeout(300);
        if ((await page.locator(`.favsec [data-write="${id}"]`).count()) !== 1) bad.push("入れた問題がホームに並ばない");
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("roppo-quest-v2") || "{}").fav);
        if (!Array.isArray(saved) || saved[0] !== id) bad.push("お気に入りが保存されない");
        await page.click(".favsec [data-favdel]"); await page.waitForTimeout(300);
        if (await page.locator(".favsec .favrow").count()) bad.push("✕で外れない");
      }
    }
    // 入口：ホームで「入口をお気に入りにする」から入れると並び、押すとその入口が開く
    await page.evaluate(() => showOffice()); await page.waitForTimeout(300);
    await page.evaluate(() => { document.querySelector(".favpick").open = true; });
    if (!(await page.locator('[data-favtog="e:gyosei"]').count())) bad.push("入口の候補に行政書士が無い");
    else {
      await page.click('[data-favtog="e:gyosei"]'); await page.waitForTimeout(300);
      if ((await page.locator('.favsec [data-favgo="e:gyosei"]').count()) !== 1) bad.push("入れた入口がお気に入りに並ばない");
      else { await page.click('.favsec [data-favgo="e:gyosei"]'); await page.waitForTimeout(500);
        if (await page.locator(".favsec").count()) bad.push("入口を押しても画面が変わらない"); }
    }
    if (bad.length) ng(`お気に入り: ${bad.join(" / ")}`); else ok("お気に入り：☆で入れるとホームに並び、✕で外れ、保存される。今日の学習のボタンは①から始まると書いてある");
    await page.close();
  }
  // オフライン：一度開いたあと、ネットが切れても画面と条文の本文が出ること（sw.js が jobun.json も取っておく）
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`オフライン: ${e.message}`));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(url, { waitUntil: "load" });
    const ready = await page.evaluate(async () => { const r = await Promise.race([navigator.serviceWorker.ready, new Promise((ok) => setTimeout(ok, 30000, null))]);
      if (!r) return false; const c = await caches.open("tenbin-" + window.TENBIN_VER);
      // 画面が頼んだ jobun.json?v=… の写しは消し、先に取っておいた jobun.json だけで開き直せるか見る
      for (const k of await c.keys()) if (new URL(k.url).pathname.endsWith("/jobun.json") && new URL(k.url).search) await c.delete(k);
      return !!(await c.match("jobun.json")); }).catch(() => false);
    if (!ready) ng("オフライン: sw.js が jobun.json を取っておかない");
    else {
      await ctx.setOffline(true);
      await page.evaluate(() => { window.__beforeReload = true; });
      await page.reload({ waitUntil: "load" }).catch(() => {});
      const r = await page.evaluate(async () => { const got = await Promise.race([window.TENBIN_JOBUN, new Promise((ok) => setTimeout(ok, 15000, "時間切れ"))]);
        return { got, n: typeof GY_JOBUN === "undefined" ? 0 : Object.keys(GY_JOBUN).length, text: (document.body.innerText || "").trim().length, stale: !!window.__beforeReload }; }).catch((e) => ({ got: e.message, n: 0, text: 0 }));
      if (r.stale) ng("オフライン: 開き直せず、前の画面のまま（sw.js が index.html を返していない）");
      else if (r.got !== true || r.n < 1000 || r.text < 20) ng(`オフライン: 開き直すと画面か条文の本文が出ない（${JSON.stringify(r)}）`);
      else ok(`オフライン: 開き直しても画面と条文の本文（${r.n}条）が出る`);
    }
    await ctx.close();
  }
  await browser.close(); server.close();
  if (errors.length) errors.forEach((e) => ng("JS のエラー: " + e)); else ok("JS のエラーなし");
}
// 6. 作り直して比べる（版は今の index.html と同じにする。アイコンは Chromium の版で画素が揺れるので比べない）
if (process.argv.includes("--rebuild") && swVer) {
  const v = swVer, epoch = Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)) / 1000;
  const out = mkdtempSync(join(tmpdir(), "tenbin-build-"));
  try {
    execFileSync(process.execPath, ["tools/build_pwa.mjs", "index.html", out], { stdio: "pipe", env: { ...process.env, SOURCE_DATE_EPOCH: String(epoch) } });
    for (const f of ["index.html", "jobun.json", "sw.js", "manifest.webmanifest"]) {
      if (readFileSync(join(out, f), "utf8") === readFileSync(f, "utf8")) ok(`作り直した ${f} が今のものと同じ`);
      else ng(`作り直した ${f} が今のものと違う。生成物を手で直さず、node tools/build_pwa.mjs <元のHTML> . で作り直す`);
    }
    // 本体（claude.ai 版の単体HTML）からも作れるか。本体だけを取り出したファイルから作り直し、同じ index.html になるか確かめる
    const html = readFileSync("index.html", "utf8"), a = html.indexOf("</head><body>\n"), z = html.lastIndexOf('\n<p id="tenbin-foot" style="text-align:center;margin:16px 0 24px;font:13px system-ui,sans-serif">');
    if (a < 0 || z < a) ng("index.html から本体を取り出せない（check.mjs の境目を build_pwa.mjs に合わせる）");
    else {
      const src = join(out, "app.html"), out2 = join(out, "from-app");
      writeFileSync(src, html.slice(a + "</head><body>\n".length, z));
      execFileSync(process.execPath, ["tools/build_pwa.mjs", src, out2], { stdio: "pipe", env: { ...process.env, SOURCE_DATE_EPOCH: String(epoch) } });
      if (readFileSync(join(out2, "index.html"), "utf8") === html) ok("本体のHTMLから作り直しても同じ index.html になる");
      else ng("本体のHTMLから作り直すと index.html が変わる（build_pwa.mjs が本体を index.html と取り違えていないか）");
    }
  } catch (e) { ng("作り直しに失敗: " + String(e.stderr || e.message).split("\n").slice(0, 5).join(" ")); }
}

process.exit(bad ? 1 : 0);
