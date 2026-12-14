import test from "node:test";
import assert from "node:assert/strict";
import { speechList, receiptList } from "../lib/capture.mjs";
import { change, phoneDay, localApi } from "../lib/local.mjs";
import { parseGroceries } from "../lib/inventory.mjs";

const today = "2026-12-14";
const state = () => ({ batches: [], recents: [] });
const eggs = { name: "鸡蛋", quantity: "12个", storedOn: today, storage: "fridge", state: "raw", id: "batch-a" };
const operate = (db, path, method, body, time = 1) =>
  change(db, new URL(path, "https://appassets.androidplatform.net"), method, body, today, time);

test("Mandarin numbers, multiple foods, measures and English speech create editable lines", () => {
  assert.equal(speechList("我买了十二个鸡蛋五个苹果还有五百克猪里脊。"), "12个鸡蛋\n5个苹果\n500克猪里脊");
  assert.equal(speechList("十二可鸡蛋五克苹果五百可猪里脊", true), "12个鸡蛋\n5个苹果\n500克猪里脊");
  assert.equal(speechList("五克苹果"), "5克苹果");
  assert.equal(speechList("五百克苹果", true), "500克苹果");
  assert.equal(speechList("两盒牛排，一袋小馄饨，半斤羊肉卷"), "2盒牛排\n1袋小馄饨\n0.5斤羊肉卷");
  assert.equal(speechList("Twelve eggs and five apples, 500 grams of salmon."), "12 eggs\n5 apples\n500 g salmon");
  assert.equal(parseGroceries(speechList("一袋小馄饨"))[0].storage, "freezer");
});

test("receipt removes common headers, money columns, totals and traditional Chinese footer", () => {
  const receipt = "家庭超市\n鸡蛋 12个 15.00\n苹果 5个 3.80 19.00\nSalmon 500g 28.50\n合计 62.50\n謝謝惠顧";
  assert.equal(receiptList(receipt), "鸡蛋 12个\n苹果 5个\nSalmon 500g");
  assert.equal(receiptList("QTY PRICE\nMilk $3.50\nApples x2  $6.00\nTotal $9.50"), "Milk\nApples 2");
  assert.equal(parseGroceries(receiptList("Milk $3.50"))[0].quantity, "");
  assert.equal(receiptList("收银员 003\n2026-12-01\n1234567890"), "");
});

test("phone storage uses local calendar, deduplicates imports and filters out sample and server fields", () => {
  assert.equal(phoneDay(new Date(2026, 11, 14, 0, 1)), today);
  const db = state();
  const items = [{ ...eggs, profile: { untrusted: true }, revision: 3 }, { ...eggs, id: "sample-1", sample: true }];
  assert.equal(operate(db, "copy", "POST", items).added, 1);
  assert.equal(operate(db, "copy", "POST", items).added, 0);
  assert.equal(db.batches[0].profile, undefined);
  assert.equal(db.batches[0].revision, 1);
  assert.equal(db.batches.length, 1);
  assert.throws(() => operate(db, "copy", "POST", [{ ...eggs, id: "other", storedOn: "bad" }]));
});

test("offline quantities, edits, conflicts, removal, undo and expiry", () => {
  const db = state();
  operate(db, "groceries", "POST", [eggs]);
  assert.equal(operate(db, "groceries", "POST", [eggs]).added, 0);
  operate(db, "batches/batch-a/quantity", "PATCH", { quantity: "11个", revision: 1 });
  assert.equal(db.recents[0].quantity, "12个");
  assert.throws(() => operate(db, "batches/batch-a?revision=1", "DELETE"), /changed/);
  const token = operate(db, "batches/batch-a?revision=2", "DELETE");
  assert.equal(db.batches.length, 0);
  operate(db, "restore", "POST", token);
  assert.equal(db.batches[0].quantity, "11个");
  assert.throws(() => operate(db, "restore", "POST", token));
  operate(db, "batches/batch-a", "PATCH", { ...eggs, revision: 3, packageDate: "2026-12-20" });
  const second = operate(db, "batches/batch-a?revision=4", "DELETE");
  assert.throws(() => operate(db, "restore", "POST", second, 40000), /expired/);
});

test("phone display cannot write", async () => {
  await assert.rejects(localApi("batches", { method: "POST" }, true), /View only/);
});
