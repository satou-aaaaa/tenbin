// 肢別○×の「もとの問題から肢を取り出す」部分（画面なし・DOM なし）。
// index.html の「ox-core:begin 〜 ox-core:end」はこのファイルの写し（export を外しただけ）。tools/check.mjs が同じかを比べる。
// 有料の問題（tenbin-paid）も同じ規則で肢にできる（TenbinOx.fromQuestion）。
// 肢 = { id: "<問題id>.<番号>", of: 問題id, sub, topic, text: 記述, ok: 正しいなら true, why: 理由, art: 根拠, pre: 前提, basis: 判断の基準 }
// ox-core:begin
const OX_NEG = /誤っているもの|誤りであるもの|妥当でないもの|正しくないもの|適切でないもの|不適当なもの/;
const OX_ASK = /(正しい|誤っている|誤りである|妥当|適切|不適当|正しくない)/;
const OX_SKIP = /前記|上記|次のア|アからオ|ア〜|組合せ|いくつ|全てを掲げ|最も|空欄|［ア］|（ア）|下線|別紙|図/;
const OX_REF = /^(この|その|前者|後者|いずれの|上記|前記|これら|それ)|肢[1-5１-５]|選択肢|前の記述|前項の記述/;
const OX_KANA = "アイウエオ";
const oxTrim = s => String(s || "").replace(/[、,\s]+$/, "").replace(/(に関する|に関し|についての|について|における|に係る|の)$/, "").replace(/[、,\s]+$/, "");
// 問題文の1行目から、肢だけでは意味が通らないときに添える「前提」と「判断の基準」を取り出す
function oxContext(line) {
  const ss = String(line).match(/[^。]+。?/g) || [String(line)];
  let k = ss.findIndex(s => /次の/.test(s) && /(どれか|いくつ|いずれか)/.test(s));
  if (k < 0) k = ss.findIndex(s => /(どれか|いずれか)/.test(s));
  if (k < 0) k = ss.length - 1;
  const a = ss[k], m = /次の/.exec(a), b = /のうち、?(.*)$/.exec(a);
  const pre = [ss.slice(0, k).join(""), m ? oxTrim(a.slice(0, m.index)) : "", ss.slice(k + 1).join("")].filter(Boolean).join("　");
  const basis = b ? b[1].replace(/(正しい|誤っている|誤りである|妥当|適切|不適当|正しくない)[\s\S]*$/, "").replace(/[、,\s]+$/, "") : "";
  return { pre, basis };
}
const oxClean = t => String(t || "").replace(/^正解です。/, "").trim();
const oxMake = (q, n, text, ok, why, ctx) => ({ id: `${q.id}.${n}`, of: q.id, sub: q.sub, topic: q.topic, text, ok: !!ok, why, art: q.art || "", pre: ctx.pre, basis: ctx.basis });
// 5肢・4肢の択一（「正しいもの」「誤っているもの」を選ぶ問題）。各肢の正誤は答え合わせの表示と同じ規則で決める
function oxFromChoices(q) {
  const line = String(q.q).split("\n")[0];
  if (q.tf === false || !Array.isArray(q.c) || OX_SKIP.test(line) || !OX_ASK.test(line) || /^[ア-オ]　/m.test(q.q)) return [];
  const neg = OX_NEG.test(line), ctx = oxContext(line), out = [];
  q.c.forEach((t, i) => {
    const why = oxClean(q.ex && q.ex[i]);
    if (!why || t.length < 6 || OX_REF.test(t)) return;
    out.push(oxMake(q, i + 1, t, q.tf ? q.tf[i] : neg ? i !== q.a : i === q.a, why, ctx));
  });
  return out;
}
// 「ア・イ・ウ…の各記述の正誤の組合せ」の問題。記述は問題文の「ア　…」の行、正誤と理由は解説 d の「ア（正しい）」から取る
function oxFromCombo(q) {
  if (q.tf !== false || !Array.isArray(q.d) || /いくつ|全てを掲げ/.test(q.q)) return [];
  const rows = {}; String(q.q).split("\n").forEach(l => { const m = /^([ア-オ])　(.+)$/.exec(l); if (m) rows[m[1]] = m[2].trim(); });
  const first = String(q.q).split("\n")[0], pre = /^(.*?)に関する次の/.exec(first), bs = /各記述について、(.*?)(検討し|判断し)/.exec(first);
  const ctx = { pre: pre ? oxTrim(pre[1]) : "", basis: bs ? bs[1].replace(/[、,\s]+$/, "") : "" };
  const out = [];
  for (const [i, kana] of [...OX_KANA].entries()) {
    const d = q.d.find(x => x[0] === `${kana}（正しい）` || x[0] === `${kana}（誤り）`);
    if (!rows[kana] || !d || !oxClean(d[1])) continue;
    if (OX_REF.test(rows[kana])) continue;
    out.push(oxMake(q, i + 1, rows[kana], d[0].endsWith("（正しい）"), oxClean(d[1]), ctx));
  }
  return out;
}
// 司法書士の組合せ問題のもとデータ { id, sub, topic, lead, s: [[記述, 正しいか, 理由]…], art }
function oxFromKumi(k) {
  const ctx = oxContext(k.lead), out = [];
  k.s.forEach((x, i) => { if (!OX_REF.test(x[0]) && oxClean(x[2])) out.push(oxMake(k, i + 1, x[0], x[1], oxClean(x[2]), ctx)); });
  return out;
}
function oxFromQuestion(q) { return q && q.s && q.lead ? oxFromKumi(q) : q && q.tf === false ? oxFromCombo(q) : oxFromChoices(q); }
// 同じ記述（共有の問題・言い換えなしの重なり）を1つにする
function oxDedupe(items) { const seen = new Set(); return items.filter(it => { const k = it.text.replace(/\s+/g, ""); if (seen.has(k)) return false; seen.add(k); return true; }); }
// 形の検査（ox-*.json と、問題から作った肢の両方に使う）。誤りの一覧を返す（空なら良い）
function oxCheckItem(it) {
  const e = [];
  if (!/^[a-z]{2}-[a-z]*\d+\.\d+$/.test(it.id || "")) e.push("id の形（例 tk-n001.2）");
  if (!it.of || !String(it.id).startsWith(it.of + ".")) e.push("of は id の前半（問題 id）と同じ");
  if (typeof it.text !== "string" || it.text.length < 6) e.push("text（記述）");
  if (typeof it.ok !== "boolean") e.push("ok は true か false");
  if (typeof it.why !== "string" || it.why.trim().length < 6) e.push("why（理由）が要る");
  if (typeof it.art !== "string" || !it.art) e.push("art（根拠）が要る");
  if (!it.sub || !it.topic) e.push("sub・topic が要る");
  return e;
}
// ox-core:end
export { OX_NEG, oxContext, oxFromChoices, oxFromCombo, oxFromKumi, oxFromQuestion, oxDedupe, oxCheckItem };
