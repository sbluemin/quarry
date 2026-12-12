// Emit dialect-specific SQL, without replacing existing rows when demo data is reloaded.
const ms = process.argv[2] === "sqlserver";
const text = ms ? "NVARCHAR" : "VARCHAR";
const id = ms ? "INT IDENTITY(1,1)" : "INT AUTO_INCREMENT";
const tables = {
  customers: [
    `name ${text}(80) NOT NULL, email ${text}(150) UNIQUE, city ${text}(60), tier ${text}(20) NOT NULL`,
    [],
  ],
  products: [
    `sku ${text}(20) UNIQUE, name ${text}(100) NOT NULL, category ${text}(80), price DECIMAL(12,2), stock INT`,
    [],
  ],
  orders: [
    `order_no ${text}(20) UNIQUE, customer ${text}(80) NOT NULL, status ${text}(24), total_krw INT, channel ${text}(30), ordered_at DATETIME, customer_id INT REFERENCES customers(id), note ${text}(300)`,
    [],
  ],
  order_items: [
    "order_id INT REFERENCES orders(id), product_id INT REFERENCES products(id), quantity INT, unit_price DECIMAL(12,2)",
    [],
  ],
  payments: [
    `order_id INT REFERENCES orders(id), method ${text}(50), amount INT, paid_at DATETIME`,
    [],
  ],
  shipments: [
    `order_id INT REFERENCES orders(id), city ${text}(60), tracking_no ${text}(40)`,
    [],
  ],
};
const catalog = [
  ["아카이브 노트 A5", "문구", 12000],
  ["스틸 볼펜", "문구", 18000],
  ["리넨 커버", "패브릭", 27000],
  ["유리 서버", "커피", 28500],
  ["드립백 10개입", "커피", 15000],
  ["스테인리스 텀블러", "주방", 34000],
  ["무소음 탁상시계", "인테리어", 32000],
  ["오크 트레이", "주방", 42000],
  ["데스크 매트", "오피스", 24500],
  ["미니 테이블 램프", "인테리어", 59000],
  ["도자기 머그", "주방", 16000],
  ["USB-C 케이블", "오피스", 9900],
];
const customers = [
  "김민서",
  "박준호",
  "이서연",
  "한수빈",
  "최현우",
  "정예린",
  "오도윤",
  "윤지후",
  "송유나",
  "강다은",
  "한지민",
  "임서진",
  "이하윤",
  "한도윤",
  "허지훈",
  "최연우",
  "유소희",
  "권현준",
  "하승민",
  "이수아",
  "유현우",
  "문정원",
  "강유진",
  "김민호",
  "권서윤",
  "구하람",
  "이소영",
  "황지호",
  "송채원",
  "최유리",
];
catalog.forEach(([name, category, price], i) =>
  tables.products[1].push([
    "KR-" + String(i + 1).padStart(4, "0"),
    name,
    category,
    price,
    (i * 47 + 25) % 100,
  ]),
);
customers.forEach((name, i) =>
  tables.customers[1].push([
    name,
    "shopper" + (i + 1) + "@example.com",
    ["서울", "부산", "제주", "인천", "대전", "대구"][i % 6],
    ["gold", "silver", "basic"][i % 3],
  ]),
);
for (let i = 0; i < 256; i++) {
  const c = (i * 7) % customers.length,
    status = [
      "paid",
      "shipped",
      "delivered",
      "paid",
      "pending",
      "refunded",
      "delivered",
      "shipped",
      "pending",
      "paid",
      "delivered",
    ][i % 11];
  let total = 0;
  for (let j = 0; j <= i % 3; j++) {
    const p = (i * 5 + j) % 12,
      qty = 1 + ((i + j) % 2);
    total += catalog[p][2] * qty;
    tables.order_items[1].push([i + 1, p + 1, qty, catalog[p][2]]);
  }
  const at = new Date(Date.UTC(2026, 11, 12, 16, 42 - i * 197, -i * 23))
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
  tables.orders[1].push([
    "Q-" + (10001 + i),
    customers[c],
    status,
    total,
    ["Web", "iOS", "Android", "iOS", "Web"][i % 5],
    at,
    c + 1,
    i % 8 === 1 ? "문 앞에 놓아주세요" : null,
  ]);
  if (status !== "pending")
    tables.payments[1].push([i + 1, ["card", "bank", "pay"][i % 3], total, at]);
  if (["shipped", "delivered"].includes(status))
    tables.shipments[1].push([
      i + 1,
      tables.customers[1][c][2],
      "KR-" + (100400 + i),
    ]);
}
const value = (v) =>
  typeof v === "string"
    ? (ms ? "N" : "") + "'" + v.replaceAll("'", "''") + "'"
    : v === null
      ? "NULL"
      : String(v);
for (const [name, [columns, data]] of Object.entries(tables)) {
  const create = `CREATE TABLE ${ms ? "" : "IF NOT EXISTS "}${name} (id ${id} PRIMARY KEY, ${columns});`;
  const rows = data
    .map((fields, i) => "(" + [i + 1, ...fields].map(value).join(",") + ")")
    .join(",\n");
  const names = [
    "id",
    ...columns.split(/, (?=[a-z])/).map((s) => s.split(" ")[0]),
  ].join(",");
  if (ms) {
    console.log(`IF OBJECT_ID(N'dbo.${name}', N'U') IS NULL BEGIN
   ${create}
   SET IDENTITY_INSERT ${name} ON;
   INSERT INTO ${name} (${names}) VALUES ${rows};
   SET IDENTITY_INSERT ${name} OFF;
  END;
  GO`);
  } else
    console.log(
      `${create}\nINSERT IGNORE INTO ${name} (${names}) VALUES ${rows};`,
    );
}
