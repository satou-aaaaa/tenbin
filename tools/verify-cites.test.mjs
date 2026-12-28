import test from "node:test";
import assert from "node:assert/strict";
import { compare, caseNo, reportForm, loadCites } from "./verify-cites.mjs";

// 裁判所のページに出る文字（実物の書き方）
const page = "事件番号 昭和60(行ツ)124 事件名 優生保護法指定医の指定取消処分取消等請求事件 裁判年月日 昭和63年6月17日 法廷名 最高裁判所第二小法廷 判例集等巻・号・頁 集民 第154号201頁";
const base = { date: "昭和63年6月17日", no: "昭和60年(行ツ)第124号", report: "集民154号201頁" };

test("正しい引用は食い違いなし", () => assert.deepEqual(compare(base, page), []));
test("事件番号の書き違い（菊田医師事件の誤り）を検出する", () => {
  const p = compare({ ...base, no: "昭和59年(行ツ)第24号" }, page);
  assert.equal(p.length, 1); assert.match(p[0], /事件番号/);
});
test("日付の書き違いを検出する", () => assert.match(compare({ ...base, date: "昭和63年6月16日" }, page)[0], /裁判年月日/));
test("判例集の頁の書き違いを検出する", () => assert.match(compare({ ...base, report: "集民154号202頁" }, page)[0], /巻号頁/));
test("判例時報など裁判所のページに出ない判例集は照合しない（他は照合する）", () => assert.deepEqual(compare({ ...base, report: "判例時報1289号39頁" }, page), []));
test("元年は1年として照合する", () => {
  assert.equal(caseNo("平成元年(オ)第762号"), "平成1(オ)762");
  assert.deepEqual(compare({ date: "平成7年3月7日", no: "平成元年(オ)第762号", report: "民集49巻3号687頁" }, "平成1(オ)762 平成7年3月7日 民集 第49巻3号687頁"), []);
});
test("「等」つきの事件番号も照合できる", () => assert.equal(caseNo("平成23年(行ツ)第177号等"), "平成23(行ツ)177等"));
test("判例集の書き方の変換", () => { assert.equal(reportForm("民集62巻8号2029頁"), "民集第62巻8号2029頁"); assert.equal(reportForm("集民105号309頁"), "集民第105号309頁"); });
test("index.html の CITES を読み込める（件数・必須の項目）", async () => {
  const { readFileSync } = await import("node:fs");
  const cites = loadCites(readFileSync(new URL("../index.html", import.meta.url), "utf8"));
  assert.ok(cites.length >= 100);
  for (const c of cites) { assert.ok(c.date && c.name && c.court, c.name); assert.ok(c.url || c.note, c.name + "：URLも注記もない"); }
});
