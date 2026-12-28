// 参考判例（index.html の CITES）を、裁判所ウェブサイトのページと突き合わせる。
// 照合するもの：裁判年月日・事件番号・判例集の巻号頁（民集・刑集・集民・集刑）。
// 使い方：node tools/verify-cites.mjs [index.html]    （通信で取れなかった分は警告だけ。食い違いは失敗）
// 経緯：2026-12-29 菊田医師事件の事件番号の書き違い（昭和59年(行ツ)第24号→正しくは昭和60年(行ツ)第124号）を、
// 手作業の確認が見逃していた。引用を手で書く限り起きるので、毎回ページと突き合わせる検査にした。
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const strip = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ");
const nospace = s => s.replace(/\s+/g, "");
// 「平成元年(オ)第762号」→「平成1(オ)762」（裁判所のページの書き方）。「第」「号」を除き、元年は1年。
export const caseNo = s => s.replace(/元年/, "1年").replace(/年\(/, "(").replace(/\)第/, ")").replace(/号(等)?$/, "$1");
// 「民集49巻3号687頁」→「民集第49巻3号687頁」、「集民105号309頁」→「集民第105号309頁」
export const reportForm = s => s.replace(/(民集|刑集)(\d+)巻(\d+)号(\d+)頁/, "$1第$2巻$3号$4頁").replace(/(集民|集刑)(\d+)号(\d+)頁/, "$1第$2号$3頁");

// 引用 c とページの文字 text を比べ、食い違いの一覧を返す（空なら一致）
export function compare(c, pageText) {
  const t = nospace(pageText), problems = [];
  if (!t.includes(nospace(c.date))) problems.push(`裁判年月日が違う（${c.date}）`);
  if (!t.includes(nospace(caseNo(c.no)))) problems.push(`事件番号が違う（${c.no}）`);
  const rp = nospace(c.report || "");
  if (/^(民集|刑集|集民|集刑)/.test(rp) && !t.includes(nospace(reportForm(rp)))) problems.push(`判例集の巻号頁が違う（${c.report}）`);
  return problems;
}

export function loadCites(html) {
  const i = html.indexOf("const CITES = [");
  if (i < 0) throw new Error("index.html に CITES が見つからない");
  const j = html.indexOf("\n];", i);
  return JSON.parse(html.slice(i + "const CITES = ".length, j + 2));
}

const get = url => { for (let n = 0; n < 3; n++) { try { return execFileSync("curl", ["-s", "-m", "30", "-f", url], { encoding: "utf8", maxBuffer: 20e6 }); } catch { /* 再試行 */ } } return null; };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cites = loadCites(readFileSync(process.argv[2] || "index.html", "utf8"));
  let ng = 0, warn = 0, ok = 0;
  for (const c of cites) {
    if (!c.url) { // 裁判所のサイトに本文がない判例（大審院など）は、注記で理由を書く
      if (!c.note) { console.log(`✗ ${c.name}：裁判所のURLも注記もない`); ng++; } else ok++;
      continue;
    }
    if (!c.url.startsWith("https://www.courts.go.jp/")) { console.log(`✗ ${c.name}：裁判所以外のURL ${c.url}`); ng++; continue; }
    const h = get(c.url);
    if (h === null) { console.log(`△ ${c.name}：ページを取れなかった（警告）`); warn++; continue; }
    const p = compare(c, strip(h));
    if (p.length) { console.log(`✗ ${c.name}：${p.join("・")}　${c.url}`); ng++; } else ok++;
    await new Promise(r => setTimeout(r, 300));
  }
  console.log(`参考判例 ${cites.length}件：一致または注記あり ${ok}、食い違い ${ng}、取れず ${warn}`);
  process.exit(ng ? 1 : 0);
}
