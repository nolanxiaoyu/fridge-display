function chineseNumber(raw) {
  const digits = "零一二三四五六七八九";
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0, current = 0;
  for (const ch of raw.replaceAll("两", "二").replaceAll("〇", "零")) {
    if (units[ch]) {
      total += (current || 1) * units[ch];
      current = 0;
    } else current = current * 10 + digits.indexOf(ch);
  }
  return String(total + current);
}

const english = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const measures = { kilograms: "kg", kilogram: "kg", grams: "g", gram: "g", liters: "L", liter: "L", milliliters: "ml", milliliter: "ml", pounds: "lb", pound: "lb" };

export function speechList(text, offline = false) {
  const normalized = text.normalize("NFKC")
    .replace(/(?:帮我|今天|我)?(?:买了|购买了|放入|放进冰箱|添加|存入)|^(?:I bought|add)\s+/gi, "")
    .replace(/半斤/g, "0.5斤")
    .replace(/[零〇一二两三四五六七八九十百千]+(?=个|只|颗|克|公斤|千克|斤|包|袋|盒|根|瓶|条|片|枚|块|份|升|毫升|罐|[可课](?:鸡蛋|苹果|橙子|梨|西红柿|土豆|猪|牛|羊|鱼|三文鱼))/g, chineseNumber)
    // The embedded Mandarin recognizer often confuses ge and ke. Show the
    // original transcript alongside these draft corrections for review.
    .replace(/(\d+)([可课克])(?=鸡蛋|苹果|橙子|梨|西红柿|土豆)/g,
      (raw, count) => offline && Number(count) < 50 ? count + "个" : raw)
    .replace(/(\d+)[可课](?=猪|牛|羊|鱼|三文鱼)/g, (raw, count) => offline ? count + "克" : raw)
    .replace(/\b[a-z]+\b/gi, word => {
      const key = word.toLowerCase();
      return english.includes(key) ? String(english.indexOf(key)) : Object.hasOwn(measures, key) ? measures[key] : word;
    })
    .replace(/\s+of\s+/gi, " ")
    .replace(/(?:还有|以及|然后|和)(?=\s*\d)|\band\b|[，,、。;；\n]|[.!?](?!\d)/gi, "\n")
    .replace(/([^\d.\s])\s*(?=\d+(?:\.\d+)?\s*(?:个|只|颗|克|公斤|千克|斤|包|袋|盒|根|瓶|条|片|枚|块|份|升|毫升|罐))/g, "$1\n");
  return normalized.split("\n").map(line => line.trim()).filter(Boolean).join("\n");
}

const irrelevant = /合计|总计|小计|优惠|找零|支付|应付|实付|收银|门店|电话|地址|时间|日期|单号|流水|交易|会员|积分|发票|谢谢|謝謝|惠顾|惠顧|欢迎|歡迎|扫码|商品名|单价|金额|数量|折扣|超市|便利店|购物小票|人民币|银行卡|现金|\b(?:subtotal|total|tax|change|balance|cash|visa|mastercard|debit|credit|card|purchase|discount|payment|receipt|store|tel|qty|price|amount|date|time|cashier|thanks?|welcome|market|supermarket)\b/i;

// Return an editable draft. Never infer a quantity from a money column.
export function receiptList(text) {
  const foods = [];
  for (const raw of text.normalize("NFKC").split(/\r?\n/)) {
    let line = raw.trim().replace(/\s+/g, " ");
    if (!line || irrelevant.test(line.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, "$1")) || /https?:|www\.|\d{1,2}:\d{2}|^\d{4}[-/]/i.test(line)) continue;
    line = line.replace(/^\s*[*#-]?\s*\d{5,}\s*/, "")
      .replace(/\s*[@]\s*[$¥€£]?\s*\d.*$/, "")
      .replace(/(?:\s*[$¥€£]\s*\d+(?:\.\d+)?|\s*\d+\.\d{2}(?:元)?|\s+\d+元)(?:\s*[A-Z])?$/i, "")
      .replace(/(?:^|\s)(?:[$¥€£]\s*)?\d+\.\d{2}(?=\s|$)/g, " ")
      .replace(/\s*[x×*]\s*(\d+(?:\.\d+)?)$/i, " $1")
      .replace(/^(\d+)\s*[x×*]\s*/i, "$1 ")
      .replace(/^[#*·-]+|[·*:-]+$/g, "").replace(/\s+/g, " ").trim();
    if (!/[\p{L}]/u.test(line) || line.length > 140 || /^\d{6,}/.test(line)) continue;
    if (/[\u3400-\u9fff]/.test(line)) line = line.replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, "$1");
    foods.push(line.replace(/\s*\(\s*促销\s*\)$/, ""));
  }
  return foods.join("\n");
}
