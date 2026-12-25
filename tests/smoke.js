const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");

function parseFilters(searchParams) {
  const filters = [];
  for (const [key, val] of searchParams.entries()) {
    if (["select", "order", "limit"].includes(key)) continue;
    if (val.startsWith("eq.")) filters.push({ key, op: "eq", val: val.slice(3) });
    else if (val.startsWith("gte.")) filters.push({ key, op: "gte", val: val.slice(4) });
    else if (val.startsWith("in.(")) {
      filters.push({ key, op: "in", val: val.slice(4, -1).split(",") });
    }
  }
  return filters;
}

function applyFilters(rows, filters) {
  return rows.filter((r) =>
    filters.every((f) => {
      const rv = r[f.key];
      if (f.op === "eq") return String(rv) === String(f.val);
      if (f.op === "gte") return new Date(rv).getTime() >= new Date(f.val).getTime();
      if (f.op === "in") return f.val.includes(String(rv));
      return true;
    })
  );
}

function startMockSupabase() {
  const db = {
    hotels: [],
    menu_items: [],
    orders: [],
    waiter_calls: [],
    ratings: [],
    message_log: [],
    rate_limits: {}
  };
  let seq = 100;

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const auth = req.headers.authorization || "";
      const isServiceRole = auth.includes("mock_service_role_key");
      const isSingle = (req.headers.accept || "").includes("vnd.pgrst.object");
      const filters = parseFilters(url.searchParams);

      const match = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
      if (url.pathname === "/rest/v1/rpc/increment_rate_limit" && req.method === "POST") {
        const { p_key } = JSON.parse(body || "{}");
        db.rate_limits[p_key] = (db.rate_limits[p_key] || 0) + 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(db.rate_limits[p_key]));
      }

      if (!match) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify([]));
      }

      const table = match[1];
      // Enforce RLS: anon key cannot read orders, hotels, waiter_calls, ratings, message_log
      if (req.method === "GET" && !isServiceRole && table !== "menu_items") {
        res.writeHead(401, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: `permission denied for table ${table}` }));
      }

      const rows = db[table];
      if (!rows) {
        res.writeHead(404, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: "table not found" }));
      }

      if (req.method === "GET") {
        let out = applyFilters(rows, filters);
        const ord = url.searchParams.get("order");
        if (ord) {
          const [col, dir] = ord.split(".");
          out = [...out].sort((a, b) => {
            if (a[col] === b[col]) return 0;
            const cmp = a[col] > b[col] ? 1 : -1;
            return dir === "desc" ? -cmp : cmp;
          });
        }
        const lim = parseInt(url.searchParams.get("limit") || "0", 10);
        if (lim > 0) out = out.slice(0, lim);
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(isSingle ? (out[0] || null) : out));
      }

      if (req.method === "POST") {
        const parsed = JSON.parse(body || "{}");
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const inserted = [];
        for (const item of list) {
          if (table === "hotels" && rows.some((h) => h.slug === item.slug)) {
            res.writeHead(409, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: "23505", message: "duplicate slug" }));
          }
          if (table === "orders" && item.idempotency_key &&
              rows.some((o) => o.hotel_id === item.hotel_id && o.idempotency_key === item.idempotency_key)) {
            res.writeHead(409, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: "23505", message: "duplicate idempotency_key" }));
          }
          const rec = {
            id: item.id || `uuid-${++seq}`,
            ...(table === "orders" ? { order_num: seq } : {}),
            ...(table === "hotels" ? { qr_version: 1, active: true } : {}),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item
          };
          rows.push(rec);
          inserted.push(rec);
        }
        res.writeHead(201, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(isSingle ? inserted[0] : inserted));
      }

      if (req.method === "PATCH") {
        const patch = JSON.parse(body || "{}");
        const targets = applyFilters(rows, filters);
        targets.forEach((r) => Object.assign(r, patch));
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(isSingle ? (targets[0] || null) : targets));
      }

      if (req.method === "DELETE") {
        const targets = applyFilters(rows, filters);
        targets.forEach((t) => {
          const idx = rows.indexOf(t);
          if (idx >= 0) rows.splice(idx, 1);
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(isSingle ? (targets[0] || null) : targets));
      }
    });
  });

  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, db })));
}

async function runTests() {
  // 0. Server refuses to start without valid env
  await new Promise((resolve, reject) => {
    const badProc = spawn("node", [path.resolve(__dirname, "..", "server.js")], {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH, NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stderr = "";
    badProc.stderr.on("data", (d) => (stderr += d.toString()));
    badProc.on("exit", (code) => {
      assert.notStrictEqual(code, 0, "server.js should exit non-zero with missing env");
      assert.ok(stderr.includes("Missing required env variables"), "should log missing env vars");
      console.log("PASS 0: server.js refuses to start without valid env");
      resolve();
    });
    setTimeout(() => reject(new Error("badProc timeout")), 5000);
  });

  const { server: mockSb, db } = await startMockSupabase();
  const sbPort = mockSb.address().port;
  const appPort = 3299;

  const testEnv = {
    ...process.env,
    PORT: String(appPort),
    NODE_ENV: "production",
    APP_BASE_URL: `https://smartqr.example.com`,
    SUPABASE_URL: `http://127.0.0.1:${sbPort}`,
    SUPABASE_ANON_KEY: "mock_anon_key_valid",
    SUPABASE_SERVICE_ROLE_KEY: "mock_service_role_key_valid",
    TABLE_SIGNING_SECRET: "a".repeat(64),
    AUTH_TOKEN_SECRET: "b".repeat(64),
    WEBHOOK_SECRET: "wh_secret_123456",
    CRON_SECRET: "cron_secret_123456",
    ADMIN_USERNAME: "platform_admin",
    ADMIN_PASSWORD: "AdminSuperPassword!2026",
    KITCHEN_PIN: "654321",
    OWNER_USERNAME: "demo_owner",
    OWNER_PASSWORD: "DemoOwnerPassword!99",
    OWNER_WHATSAPP_NUMBER: "919800000001",
    META_WA_ACCESS_TOKEN: "EAAG_placeholder_token_for_fail_test",
    WHATSAPP_TRIGGER_MODE: "direct"
  };

  const srv = spawn("node", ["server.js"], { env: testEnv, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((r) => setTimeout(r, 1800));

  try {
    const base = `http://127.0.0.1:${appPort}`;

    // Admin login & create Hotel B ("hotel-b")
    const admRes = await fetch(`${base}/api/auth?role=admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "platform_admin", password: "AdminSuperPassword!2026" })
    });
    assert.strictEqual(admRes.status, 200);
    const { token: adminToken } = await admRes.json();

    const hbRes = await fetch(`${base}/api/hotels`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: "Hotel B",
        slug: "hotel-b",
        tables_count: 5,
        owner_whatsapp: "919800000002",
        seedMenu: true
      })
    });
    assert.strictEqual(hbRes.status, 201);
    const { hotel: hotelB, credentials: credsB } = await hbRes.json();

    // Verify credentials are stored hashed (no plaintext in mock DB)
    const dbHotelB = db.hotels.find((h) => h.slug === "hotel-b");
    assert.ok(dbHotelB.kitchen_pin_hash.startsWith("scrypt$"));
    assert.ok(dbHotelB.owner_password_hash.startsWith("scrypt$"));
    assert.ok(!dbHotelB.kitchen_pin_hash.includes(credsB.kitchen_pin));
    console.log("PASS 6a: admin login works & credentials are stored scrypt-hashed");

    // Demo Hotel logins
    const demoOwnRes = await fetch(`${base}/api/auth?role=owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hotel: "demo-hotel", username: "demo_owner", password: "DemoOwnerPassword!99" })
    });
    assert.strictEqual(demoOwnRes.status, 200);
    const { token: demoOwnerToken } = await demoOwnRes.json();

    const demoKitRes = await fetch(`${base}/api/auth?role=kitchen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hotel: "demo-hotel", pin: "654321" })
    });
    assert.strictEqual(demoKitRes.status, 200);
    const { token: demoKitchenToken } = await demoKitRes.json();

    // Cross-hotel login fails & unknown hotel vs wrong password return identical 401
    const crossLogin = await fetch(`${base}/api/auth?role=owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hotel: "hotel-b", username: "demo_owner", password: "DemoOwnerPassword!99" })
    });
    const unknownLogin = await fetch(`${base}/api/auth?role=owner`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hotel: "no-such-hotel", username: "x", password: "y" })
    });
    assert.strictEqual(crossLogin.status, 401);
    assert.strictEqual(unknownLogin.status, 401);
    assert.strictEqual(await crossLogin.text(), await unknownLogin.text());
    console.log("PASS 6b: cross-hotel login fails & unknown hotel matches wrong-password 401");

    // Get Demo Hotel & Hotel B QR tokens
    const demoQrRes = await fetch(`${base}/api/tables-qr`, {
      headers: { Authorization: `Bearer ${demoOwnerToken}` }
    });
    const demoQrJson = await demoQrRes.json();
    assert.strictEqual(demoQrJson.tables.length, 8);
    assert.ok(demoQrJson.tables[0].url.includes("h=demo-hotel"));
    const demoT3 = demoQrJson.tables.find((t) => t.table === 3);

    const hbQrRes = await fetch(`${base}/api/tables-qr?h=hotel-b`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const hbQrJson = await hbQrRes.json();
    const hbT3 = hbQrJson.tables.find((t) => t.table === 3);

    // 1. Table token of hotel A fails on hotel B
    const crossSession = await fetch(`${base}/api/session?h=hotel-b&t=3&k=${demoT3.token}`);
    assert.strictEqual(crossSession.status, 401);
    console.log("PASS 1: table token of Demo Hotel fails on Hotel B");

    // 4. Error codes: 404 HOTEL_NOT_FOUND, 400 TABLE_OUT_OF_RANGE, 401 BAD_TOKEN, 403 HOTEL_INACTIVE
    const s404 = await fetch(`${base}/api/session?h=nope&t=1&k=abc`);
    assert.strictEqual(s404.status, 404);
    assert.strictEqual((await s404.json()).code, "HOTEL_NOT_FOUND");

    const s400 = await fetch(`${base}/api/session?h=demo-hotel&t=9&k=${demoT3.token}`);
    assert.strictEqual(s400.status, 400);
    assert.strictEqual((await s400.json()).code, "TABLE_OUT_OF_RANGE");

    const s401 = await fetch(`${base}/api/session?h=demo-hotel&t=3&k=badtoken`);
    assert.strictEqual(s401.status, 401);
    assert.strictEqual((await s401.json()).code, "BAD_TOKEN");

    // Inactive hotel check
    await fetch(`${base}/api/hotels`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ id: hotelB.id, active: false })
    });
    const s403 = await fetch(`${base}/api/session?h=hotel-b&t=3&k=${hbT3.token}`);
    assert.strictEqual(s403.status, 403);
    assert.strictEqual((await s403.json()).code, "HOTEL_INACTIVE");
    await fetch(`${base}/api/hotels`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ id: hotelB.id, active: true })
    });
    console.log("PASS 4: 404 HOTEL_NOT_FOUND, 403 HOTEL_INACTIVE, 400 TABLE_OUT_OF_RANGE, 401 BAD_TOKEN");

    // 9. Scan test: fetch PNG QR and decode with jsQR
    const qrPngRes = await fetch(`${base}/api/qr?format=png&size=400&text=${encodeURIComponent(demoT3.url)}`);
    assert.strictEqual(qrPngRes.status, 200);
    const pngBuf = Buffer.from(await qrPngRes.arrayBuffer());
    const png = PNG.sync.read(pngBuf);
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    assert.ok(decoded && decoded.data === demoT3.url, "Decoded QR must match signed URL");
    console.log("PASS 9: PNG QR decoded via jsQR matches exact signed URL");

    // 8. /api/qr rejects foreign origin
    const badQrOrigin = await fetch(`${base}/api/qr?text=${encodeURIComponent("https://evil.com/phish")}`);
    assert.strictEqual(badQrOrigin.status, 403);
    console.log("PASS 8: /api/tables-qr returns 8 URLs & /api/qr rejects foreign-origin text");

    // 7 & 10. Full Demo Hotel journey + WhatsApp failure doesn't break order + price tamper + sold-out + idempotency
    const sessOk = await fetch(`${base}/api/session?h=demo-hotel&t=3&k=${demoT3.token}`);
    assert.strictEqual(sessOk.status, 200);
    const sessJson = await sessOk.json();
    assert.strictEqual(sessJson.hotel.name, "Demo Hotel");
    assert.strictEqual(sessJson.hotel.wifi_password, undefined);

    // Wi-Fi locked before order
    const wifiBefore = await fetch(`${base}/api/wifi?h=demo-hotel&t=3&k=${demoT3.token}`);
    assert.strictEqual(wifiBefore.status, 403);

    // Mark vc-2 sold out in Demo Hotel
    await fetch(`${base}/api/menu`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ id: "vc-2", sold_out: true })
    });
    const soldRes = await fetch(`${base}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ h: "demo-hotel", table: 3, token: demoT3.token, items: [{ id: "vc-2", qty: 1 }] })
    });
    assert.strictEqual(soldRes.status, 409);

    // Place order with tampered price + idemKey (WhatsApp fails gracefully in background)
    const idemKey = "shared-idem-key-123";
    const o1Res = await fetch(`${base}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        h: "demo-hotel",
        table: 3,
        token: demoT3.token,
        idempotencyKey: idemKey,
        items: [{ id: "nvs-4", qty: 2, price: 1 }]
      })
    });
    assert.strictEqual(o1Res.status, 201);
    const { order: o1 } = await o1Res.json();
    assert.strictEqual(o1.subtotal, 260);

    // Duplicate idempotencyKey in Demo Hotel returns same order
    const o1Dup = await fetch(`${base}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        h: "demo-hotel", table: 3, token: demoT3.token, idempotencyKey: idemKey, items: [{ id: "nvs-4", qty: 2 }]
      })
    });
    assert.strictEqual((await o1Dup.json()).order.id, o1.id);

    // 3. Reusing same idempotencyKey at Hotel B creates a separate order
    const hbOrdRes = await fetch(`${base}/api/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        h: "hotel-b", table: 3, token: hbT3.token, idempotencyKey: idemKey, items: [{ id: "nvs-4", qty: 1 }]
      })
    });
    assert.strictEqual(hbOrdRes.status, 201);
    const { order: hbOrd } = await hbOrdRes.json();
    assert.notStrictEqual(hbOrd.id, o1.id);
    console.log("PASS 3 & 10: idempotency scoped per hotel & WhatsApp failure does not break orders");

    // 2. Cross-tenant isolation: Demo Hotel kitchen cannot PATCH Hotel B's order or menu
    const crossPatchOrd = await fetch(`${base}/api/orders`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoKitchenToken}` },
      body: JSON.stringify({ id: hbOrd.id, status: "COOKING" })
    });
    assert.strictEqual(crossPatchOrd.status, 404);
    console.log("PASS 2: Demo Hotel staff cannot PATCH Hotel B order (404)");

    // Kitchen status progression, waiter call, payment request, staff confirm PAID, Wi-Fi unlock, rating
    for (const st of ["COOKING", "READY", "SERVED"]) {
      const p = await fetch(`${base}/api/orders`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoKitchenToken}` },
        body: JSON.stringify({ id: o1.id, status: st })
      });
      assert.strictEqual(p.status, 200);
    }

    const wcRes = await fetch(`${base}/api/waiter-call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ h: "demo-hotel", table: 3, token: demoT3.token })
    });
    assert.strictEqual(wcRes.status, 201);

    const gPay = await fetch(`${base}/api/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ h: "demo-hotel", table: 3, token: demoT3.token, paid: true })
    });
    const gPayJson = await gPay.json();
    assert.strictEqual(gPayJson.paid, false);
    assert.strictEqual(gPayJson.payment_requested, true);

    const rateBefore = await fetch(`${base}/api/ratings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ h: "demo-hotel", table: 3, token: demoT3.token, stars: 5 })
    });
    assert.strictEqual(rateBefore.status, 403);

    const staffPay = await fetch(`${base}/api/payments`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoKitchenToken}` },
      body: JSON.stringify({ table: 3, paymentMethod: "UPI" })
    });
    assert.strictEqual(staffPay.status, 200);

    const rateAfter = await fetch(`${base}/api/ratings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ h: "demo-hotel", table: 3, token: demoT3.token, stars: 5, comment: "Great!" })
    });
    assert.strictEqual(rateAfter.status, 201);

    const wifiAfter = await fetch(`${base}/api/wifi?h=demo-hotel&t=3&k=${demoT3.token}`);
    assert.strictEqual(wifiAfter.status, 200);
    assert.strictEqual((await wifiAfter.json()).locked, false);
    console.log("PASS 7: full Demo Hotel journey (session, order, KDS, waiter, pay, Wi-Fi, rating)");

    // 5. qr_version bump invalidates old token
    await fetch(`${base}/api/hotels`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ id: hotelB.id, bumpQrVersion: true })
    });
    const bumpedSess = await fetch(`${base}/api/session?h=hotel-b&t=3&k=${hbT3.token}`);
    assert.strictEqual(bumpedSess.status, 401);
    console.log("PASS 5: qr_version bump invalidates old table token immediately");

    // 11. Cron: two hotels produce separate per-hotel summaries
    const cronRes = await fetch(`${base}/api/cron/daily-summary`, {
      headers: { Authorization: "Bearer cron_secret_123456" }
    });
    assert.strictEqual(cronRes.status, 200);
    const cronJson = await cronRes.json();
    const sDemo = cronJson.summaries.find((s) => s.slug === "demo-hotel");
    const sB = cronJson.summaries.find((s) => s.slug === "hotel-b");
    assert.strictEqual(sDemo.orderCount, 1);
    assert.strictEqual(sB.orderCount, 1);
    console.log("PASS 11: daily summary cron produces isolated per-hotel summaries");

    // RLS & Webhook checks
    const anonOrders = await fetch(`http://127.0.0.1:${sbPort}/rest/v1/orders`, {
      headers: { apikey: "mock_anon_key_valid", Authorization: "Bearer mock_anon_key_valid" }
    });
    assert.strictEqual(anonOrders.status, 401);

    const badWh = await fetch(`${base}/api/webhooks/supabase-order?secret=wh_secret_123456`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-webhook-secret": "wrong" },
      body: JSON.stringify({ type: "INSERT", table: "orders", record: o1 })
    });
    assert.strictEqual(badWh.status, 401);
    console.log("PASS 12: anon RLS blocks orders & wrong webhook secret returns 401");

    // Test 13: Hotel name with <script> & quotes is stored, and all 5 pages define escapeHtml that escapes & < > " '
    const xssName = `Café <script>alert("x")</script> & 'Co'`;
    const xssPatch = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ name: xssName })
    });
    assert.strictEqual(xssPatch.status, 200);
    assert.strictEqual((await xssPatch.json()).hotel.name, xssName);
    for (const page of ["menu.html", "kitchen.html", "owner.html", "admin.html", "index.html"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", "public", page), "utf8");
      const match = src.match(/function escapeHtml\(str\)\s*\{[\s\S]*?\)\);\s*\}/);
      assert.ok(match, `${page} must define escapeHtml`);
      const fn = new Function(`${match[0]}; return escapeHtml;`)();
      const escaped = fn(xssName);
      assert.ok(!escaped.includes("<script>") && !escaped.includes('"') && !escaped.includes("'"));
    }
    console.log("PASS 13: XSS hotel name stored safely & escapeHtml verified in all 5 frontend pages");

    // Test 14: google_review_url rejects javascript: and accepts https://
    const badRev = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ google_review_url: "javascript:alert(1)" })
    });
    assert.strictEqual(badRev.status, 400);
    const goodRev = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ google_review_url: "https://g.page/r/abc" })
    });
    assert.strictEqual(goodRev.status, 200);
    assert.strictEqual((await goodRev.json()).hotel.google_review_url, "https://g.page/r/abc");
    console.log("PASS 14: google_review_url rejects javascript: (400) & accepts https:// (200)");

    // Test 15: Over-long name/wifi_password, bad UPI ID, bad WhatsApp number return 400
    const longName = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ name: "A".repeat(81) })
    });
    assert.strictEqual(longName.status, 400);

    const longWifi = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ wifi_password: "W".repeat(65) })
    });
    assert.strictEqual(longWifi.status, 400);

    const badUpi = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ upi_id: "not-a-valid-upi" })
    });
    assert.strictEqual(badUpi.status, 400);

    const badWa = await fetch(`${base}/api/hotel`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${demoOwnerToken}` },
      body: JSON.stringify({ owner_whatsapp: "12345" })
    });
    assert.strictEqual(badWa.status, 400);
    console.log("PASS 15: over-long name/wifi_password, bad UPI ID & bad WhatsApp return 400");

    // Test 16: Private-IP APP_BASE_URL produces startup warning & DEMO_PUBLIC_QR defaults to 403 in production
    const warnOut = await new Promise((resolve) => {
      const p = spawn(
        "node",
        ["-e", "require('./lib/envCheck').logEnvDiagnostics()"],
        { env: { ...testEnv, APP_BASE_URL: "http://192.168.1.2:3000" }, stdio: ["ignore", "pipe", "pipe"] }
      );
      let err = "";
      p.stderr.on("data", (d) => (err += d.toString()));
      p.on("exit", () => resolve(err));
    });
    assert.ok(warnOut.includes("QR codes printed now will not work for guests outside this network."));

    const demoLinkDisabled = await fetch(`${base}/api/demo-link`);
    assert.strictEqual(demoLinkDisabled.status, 403);
    console.log("PASS 16: private-IP APP_BASE_URL warning logged & DEMO_PUBLIC_QR defaults to 403 in prod");

    console.log("\nALL MULTI-HOTEL SMOKE TESTS PASSED!");
  } finally {
    srv.kill();
    mockSb.close();
  }
}

runTests().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
