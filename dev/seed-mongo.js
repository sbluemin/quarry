// Run via mongosh against the Docker development service. Only demo IDs are upserted.
(() => {
  const store = db.getSiblingDB("quarry_demo");
  const id = (group, i) => new ObjectId(group + i.toString(16).padStart(16, "0"));
  const catalog = [
    ["아카이브 노트 A5", "문구", 12000, ["노트", "재생지"]],
    ["스틸 볼펜", "문구", 18000, ["필기구", "리필"]],
    ["리넨 커버", "패브릭", 27000, ["천연 섬유", "쿠션"]],
    ["유리 서버 600ml", "커피", 28500, ["홈카페", "내열유리"]],
    ["드립백 10개입", "커피", 15000, ["원두", "블렌드"]],
    ["스테인리스 텀블러", "주방", 34000, ["보온", "캠핑"]],
    ["무소음 탁상시계", "인테리어", 32000, ["시계", "데스크"]],
    ["오크 트레이", "주방", 42000, ["나무", "서빙"]],
    ["데스크 매트", "오피스", 24500, ["데스크", "펠트"]],
    ["미니 테이블 램프", "인테리어", 59000, ["조명", "LED"]],
    ["도자기 머그", "주방", 16000, ["도자기", "홈카페"]],
    ["USB-C 케이블", "오피스", 9900, ["데스크", "충전"]],
  ];
  const products = catalog.map(([name, category, price, tags], i) => ({
    _id: id("67a10001", i),
    sku: "KR-" + String(i + 1).padStart(4, "0"),
    name, category, price, tags,
    inventory: { seoul: i * 9 + 8, busan: 50 - i * 3 },
    active: i !== 11,
  }));
  const people = ["김민서", "박준호", "이서연", "한수빈", "최현우", "정예린", "오도윤", "윤지후", "송유나", "강다은"];
  const customers = people.map((name, i) => ({
    _id: id("67a10002", i),
    name, email: "shopper" + (i + 1) + "@example.com",
    tier: ["gold", "silver", "basic"][i % 3],
    shipping: { city: ["서울", "부산", "인천", "대전", "제주"][i % 5], country: "KR" },
    notifications: { email: i % 3 !== 0, sms: i % 2 === 0 },
    joinedAt: new Date(Date.UTC(2025, i, 1)),
  }));
  const orders = Array.from({ length: 168 }, (_, i) => {
    const buyer = customers[(i * 7) % customers.length];
    const items = Array.from({ length: 1 + i % 3 }, (_, j) => {
      const product = products[(i * 5 + j) % 11];
      return { sku: product.sku, name: product.name, price: product.price, quantity: (j + i) % 2 + 1 };
    });
    return {
      _id: id("67a10003", i),
      orderNo: "Q-" + String(10001 + i),
      status: ["paid", "shipped", "delivered", "paid", "pending", "refunded", "delivered"][i % 7],
      customer: { id: buyer._id, name: buyer.name, city: buyer.shipping.city },
      items, total: items.reduce((s, item) => s + item.quantity * item.price, 0),
      currency: "KRW",
      createdAt: new Date(Date.UTC(2026, 10, 1, Math.floor(i / 4) * 24 + i % 4 * 3, i % 60)),
    };
  });
  for (const [name, documents] of Object.entries({ products, customers, orders })) {
    store.getCollection(name).bulkWrite(documents.map(doc => ({
      replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
    })));
  }
  store.products.createIndex({ sku: 1 }, { unique: true });
  store.products.createIndex({ category: 1, active: 1 });
  store.customers.createIndex({ email: 1 }, { unique: true });
  store.orders.createIndex({ orderNo: 1 }, { unique: true });
  store.orders.createIndex({ status: 1, createdAt: -1 });
  store.orders.createIndex({ "customer.id": 1 });
  print("MongoDB seeded 12 products, 10 customers, 168 orders");
})();
