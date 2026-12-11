// createApp(): สร้าง Express app พร้อมทุก route (แยกจาก server.js เพื่อให้เทสได้)
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const config = require('./config');
const catalog = require('./catalog');
const orders = require('./orders');
const adapters = require('./adapters');
const security = require('./security');
const { cloudflareClientIp } = require('./client-ip');
const jobs = require('./jobs');
const repo = require('./repo');
const wallet = require('./wallet');
const topups = require('./topups');
const coupons = require('./coupons');
const authRoutes = require('./auth/routes');
const session = require('./auth/session');
const { promptPayPayload } = require('./promptpay');
const suppliers = require('./suppliers');
const covers = require('./covers');
const chat = require('./chat');

const fail = (res, code, error) => res.status(code).json({ error });
const baht = (n) => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const satang = (n) => Math.round(Number(n) * 100);
const orderLine = (o) => `${o.id} · ${o.gameName} ${o.packageName} · ${o.playerLabel || o.playerId || ''} · ${baht(o.amount)}`;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const isUniqueViolation = (e) => e && e.code === '23505'; // PostgreSQL unique_violation

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sendTransitionError(res, e) {
  if (!(e instanceof orders.TransitionError)) throw e;
  const code = { not_found: 404, conflict: 409 }[e.code] || 400;
  return fail(res, code, e.message);
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy !== undefined) app.set('trust proxy', config.trustProxy);
  if (config.trustCloudflare) app.use(cloudflareClientIp);
  app.use(security.securityHeaders);
  app.use('/api', security.cors);
  // เก็บ raw body ไว้ตรวจลายเซ็น webhook
  app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // รูปเกมที่แอดมินอัปโหลด (เก็บในฐานข้อมูล) — ไฟล์ใน public/img/games/ ถูกเสิร์ฟด้วย static ข้างบนไปก่อนแล้ว
  // content-type มาจากที่ตรวจ magic bytes ตอนอัปโหลด + nosniff (securityHeaders) · ?v=<sha8> ตรง = cache 1 ปี
  app.get('/img/games/:slug', wrap(async (req, res, next) => {
    if (!covers.SLUG_RE.test(req.params.slug)) return next();
    const c = await covers.get(req.params.slug);
    if (!c) return next();
    const fresh = req.query.v === c.sha256.slice(0, 8);
    res.set({
      'Content-Type': c.mime,
      'Content-Length': String(c.data.length),
      'Cache-Control': fresh ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: `"${c.sha256.slice(0, 16)}"`,
      'Content-Disposition': 'inline',
    });
    if (!fresh && req.get('if-none-match') === `"${c.sha256.slice(0, 16)}"`) return res.status(304).end();
    res.end(c.data);
  }));

  // ---------- public API ----------
  app.get('/api/config', (req, res) => {
    res.json({
      shopName: config.shopName,
      promptPayName: config.promptPayName,
      shopLineUrl: config.shopLineUrl,
      lookupEnabled: adapters.lookupEnabled(),
      autoFulfill: config.autoFulfill,
      orderTtlMinutes: config.orderTtlMinutes,
      topupMethods: config.topupMethods, // ช่องทางเติมเงินที่เปิด (ไม่ส่งเบอร์ร้าน)
      topupLimits: { min: config.walletTopupMin, max: config.walletTopupMax }, // พร้อมเพย์ บาทเต็มต่อครั้ง
      siteBanner: config.siteBanner,
      passwordResetEnabled: config.passwordResetEnabled,
      lineLoginEnabled: config.lineLoginEnabled,
      socialLogin: config.socialLogin, // ['google', 'facebook'] ที่ร้านตั้งค่าไว้ (ไม่ส่ง id/secret)
      // ข้อมูลร้านที่หน้าเว็บเติมด้วย fillShopInfo() — มีแต่ข้อมูลเปิดเผย (มีเทสเช็คว่าไม่มีความลับหลุด)
      shop: {
        name: config.shopName,
        lineId: config.shopLineId,
        lineUrl: config.shopLineUrl,
        facebookUrl: config.shopFacebookUrl,
        facebookName: config.shopFacebookName,
        discordUrl: config.shopDiscordUrl, // ลิงก์เชิญ Discord ของร้าน (ตรวจรูปแบบแล้ว ไม่ผ่าน = ว่าง)
        hours: config.shopHours,
        phone: config.shopPhone,
        legalName: config.shopLegalName,
        dbdId: config.shopDbdId,
        fulfillTargetMinutes: config.fulfillTargetMinutes,
        refundHours: config.refundHours,
        stuckOrderHours: config.stuckOrderHours,
        termsVersion: config.termsVersion,
      },
    });
  });

  app.get('/api/games', wrap(async (req, res) => {
    const urls = await covers.urlMap();
    res.json((await catalog.getGames()).filter((g) => g.active !== false).map((g) => catalog.publicSummary(g, urls)));
  }));

  // เกมที่ปิดขายแต่ให้หน้าแรกโชว์เป็นชิป "เร็ว ๆ นี้" (กดไม่ได้)
  app.get('/api/games-coming-soon', wrap(async (req, res) => {
    const urls = await covers.urlMap();
    res.json((await catalog.getGames()).filter((g) => g.active === false && g.comingSoon === true)
      .map((g) => catalog.comingSoonSummary(g, urls)));
  }));

  app.get('/api/games/:slug', wrap(async (req, res) => {
    const { game, closed } = await catalog.findOpenGame(req.params.slug);
    if (closed) return fail(res, 404, catalog.CLOSED_MESSAGE);
    if (!game) return fail(res, 404, 'ไม่พบเกมนี้');
    res.json(catalog.publicGame(game, await covers.urlMap()));
  }));

  app.post('/api/player/lookup', security.limits.lookup, wrap(async (req, res) => {
    const { gameSlug, playerInputs } = req.body || {};
    const { game, closed } = await catalog.findOpenGame(gameSlug);
    if (closed) return fail(res, 404, catalog.CLOSED_MESSAGE);
    if (!game) return fail(res, 400, 'ไม่พบเกมที่เลือก');
    const { inputs, error } = catalog.validateInputs(game, playerInputs);
    if (error) return fail(res, 400, error);
    if (!adapters.lookupEnabled()) return fail(res, 404, 'ระบบตรวจชื่อในเกมยังไม่เปิดใช้งาน');
    try {
      res.json(await adapters.lookupNickname(game, inputs));
    } catch (e) {
      if (!(e instanceof adapters.AdapterError)) throw e;
      fail(res, e.status, e.message);
    }
  }));

  // owned: ออเดอร์อยู่ในบัญชีที่ล็อกอินอยู่ → หน้าเว็บไม่ต้องเก็บลงเครื่องหรือใส่ token ในลิงก์
  const createdOrder = (req, o) => ({
    id: o.id,
    token: o.token,
    ...(req.member && o.userId === req.member.user.id ? { owned: true } : {}),
  });

  // สั่งซื้อได้เฉพาะสมาชิกที่ล็อกอิน → ผูกออเดอร์กับบัญชี + จำ UID
  // (ใช้ session cookie จึงต้องมาจากหน้าเว็บของร้านเท่านั้น — กัน CSRF แบบเดียวกับ /api/me/*)
  app.post('/api/orders', security.limits.createOrder, security.sameOriginOnly, session.middleware, wrap(async (req, res) => {
    if (!req.member) return fail(res, 401, 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ');
    const userId = req.member.user.id;
    const body = req.body || {};
    const key = body.idempotencyKey;
    const hasKey = key !== undefined && key !== null && key !== '';
    if (hasKey && (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(key))) {
      return fail(res, 400, 'รหัสคำสั่งซื้อ (idempotencyKey) ไม่ถูกต้อง');
    }
    // key ซ้ำของคนอื่น → ห้ามคืน id/token ของออเดอร์นั้น
    const keyTaken = () => fail(res, 409, 'รหัสคำสั่งซื้อนี้ถูกใช้แล้ว กรุณาโหลดหน้าใหม่แล้วสั่งอีกครั้ง');
    const existing = hasKey && (await orders.findByIdempotencyKey(key));
    if (existing) {
      if (existing.userId !== userId) return keyTaken();
      return res.status(200).json(createdOrder(req, existing));
    }

    const { game, closed } = await catalog.findOpenGame(body.gameSlug);
    if (closed) return fail(res, 404, catalog.CLOSED_MESSAGE);
    if (!game) return fail(res, 400, 'ไม่พบเกมที่เลือก');
    const pkg = catalog.findPackage(game, body.packageId);
    if (!pkg) return fail(res, 400, 'กรุณาเลือกแพ็กเกจ');
    const { inputs, error } = catalog.validateInputs(game, body.playerInputs);
    if (error) return fail(res, 400, error);

    // ลองดึงชื่อในเกม (ล้มเหลวก็สร้างออเดอร์ต่อได้)
    let playerNickname = null;
    if (adapters.lookupEnabled()) {
      try {
        playerNickname = (await adapters.lookupNickname(game, inputs)).nickname;
      } catch { /* ไม่เป็นไร */ }
    }

    // ที่เก็บข้อมูลกันสั่งซ้ำให้ในจังหวะเดียว (ถ้ามีคำขอซ้ำแทรกเข้ามา จะได้ออเดอร์เดิม)
    const { order, created } = await orders.create({
      gameSlug: game.slug,
      gameName: game.name,
      packageId: pkg.id,
      packageName: pkg.name,
      sku: pkg.sku || null,
      playerInputs: inputs,
      playerLabel: catalog.playerLabel(game, inputs),
      playerNickname,
      contact: text(body.contact, 100),
      amount: pkg.price,
      expiresAt: new Date(Date.now() + config.orderTtlMinutes * 60000).toISOString(),
      idempotencyKey: hasKey ? key : null,
      userId,
    });
    if (!created && order.userId !== userId) return keyTaken();
    if (created) await authRoutes.rememberPlayer(req, game, inputs);
    res.status(created ? 201 : 200).json(createdOrder(req, order));
  }));

  // เปิดออเดอร์ได้ 2 ทาง: token ในลิงก์ (guest) หรือ session ของสมาชิกที่เป็นเจ้าของออเดอร์ (หน้าบัญชี)
  async function findOrderForCustomer(req, res) {
    const token = req.query.t || (req.body && req.body.t);
    const order = await orders.find(req.params.id);
    const byToken = !!(order && token && safeEqual(order.token, token));
    const byOwner = !!(order && !token && req.member && order.userId && order.userId === req.member.user.id);
    if (!byToken && !byOwner) {
      fail(res, 404, 'ไม่พบออเดอร์ หรือลิงก์ไม่ถูกต้อง');
      return null;
    }
    if (byOwner) res.set('Cache-Control', 'no-store');
    return order;
  }

  // แจ้งโอนด้วย session (ไม่มี token) ต้องมาจากหน้าเว็บของร้านเท่านั้น (กัน CSRF) — แบบมี token ใช้ได้เหมือนเดิม
  const ownerCsrf = (req, res, next) => ((req.body && req.body.t) ? next() : security.sameOriginOnly(req, res, next));

  app.get('/api/orders/:id', session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    const data = orders.publicView(order);
    data.serverTime = new Date().toISOString();
    const open = !order.expiresAt || Date.parse(order.expiresAt) > Date.now();
    // QR หมดเวลาแล้ว (รวมช่วงไม่กี่วินาทีก่อนตัวกวาดเปลี่ยนสถานะเป็น expired)
    data.expired = order.status === 'expired' || (order.status === 'pending_payment' && !open);
    if (order.status === 'pending_payment' && open) {
      const payload = promptPayPayload(config.promptPayId, order.amount);
      data.qr = await QRCode.toDataURL(payload, { margin: 1, width: 320 });
      data.promptPayName = config.promptPayName;
    }
    res.json(data);
  }));

  // SSE: push สถานะทันทีที่เปลี่ยน (ไม่ poll ฐานข้อมูล)
  app.get('/api/orders/:id/events', session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (status, updatedAt) => res.write(`event: status\ndata: ${JSON.stringify({ status, updatedAt })}\n\n`);
    res.write('retry: 5000\n\n');
    send(order.status, order.updatedAt);
    const onStatus = (id, to, o) => {
      if (id === order.id) send(to, o && o.updatedAt);
    };
    // แชทในออเดอร์: ข้อความใหม่ทาง connection เดิม (หลุดแล้วต่อใหม่ หน้าเว็บดึงข้อความทั้งชุดใหม่)
    const onMessage = (id, m) => {
      if (id === order.id) res.write(`event: message\ndata: ${JSON.stringify(chat.customerView(m))}\n\n`);
    };
    orders.bus.on('status', onStatus);
    orders.bus.on('message', onMessage);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      orders.bus.off('status', onStatus);
      orders.bus.off('message', onMessage);
    });
  }));

  app.post('/api/orders/:id/notify', security.limits.notify, ownerCsrf, session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    try {
      await orders.transition(order.id, 'paid_pending_review', 'customer', {
        from: ['pending_payment', 'expired'],
        patch: { customerNote: text(req.body.note, 200), lineId: text(req.body.lineId, 50) },
      });
    } catch (e) {
      if (e instanceof orders.TransitionError && e.code !== 'not_found') {
        return fail(res, 400, 'ออเดอร์นี้แจ้งชำระไปแล้ว หรือไม่อยู่ในสถานะที่แจ้งโอนได้');
      }
      return sendTransitionError(res, e);
    }
    const note = text(req.body.note, 200);
    adapters.sendAlert(
      `💸 ลูกค้าแจ้งโอน${order.status === 'expired' ? ' (หลังหมดเวลา)' : ''} รอตรวจยอด: ${orderLine(order)}${note ? ` · หมายเหตุ: ${note}` : ''}`
    );
    res.json({ ok: true });
  }));

  // ---------- แชทในออเดอร์ (ลูกค้า) — สิทธิ์เดียวกับ GET /api/orders/:id ----------
  const chatFail = (res, e) => {
    if (e instanceof chat.ChatError) return fail(res, e.status, e.message);
    throw e;
  };
  const chatPayload = async (order) => {
    const list = await chat.list(order.id);
    return {
      ...chat.chatState(order),
      // ข้อความจากแอดมิน/ระบบที่ลูกค้ายังไม่เปิดอ่าน (ป้ายตัวเลขบนปุ่มแชท)
      unread: list.filter((m) => m.sender !== 'customer' && !m.readByCustomerAt).length,
      messages: list.map(chat.customerView),
    };
  };

  app.get('/api/orders/:id/messages', session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    res.set('Cache-Control', 'no-store');
    res.json(await chatPayload(order));
  }));

  // 6 ข้อความ/นาที/ออเดอร์ และ 200/วัน/IP (กันสแปม — แอดมินได้แจ้งเตือนทุกข้อความแรกในรอบ 5 นาที)
  // → true ถ้าเกินและตอบ 429 ไปแล้ว
  const chatLimited = (req, res, orderId) => {
    for (const r of [security.hit(`chat:${orderId}`, 6), security.hit(`chat-ip:${req.ip}`, 200, 24 * 3600 * 1000)]) {
      if (!r.ok) {
        res.set('Retry-After', String(r.retryAfter));
        fail(res, 429, 'ส่งข้อความถี่เกินไป รอสักครู่แล้วลองใหม่');
        return true;
      }
    }
    return false;
  };

  app.post('/api/orders/:id/messages', ownerCsrf, session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    if (chatLimited(req, res, order.id)) return;
    let message;
    try {
      message = await chat.sendFromCustomer(order, req.body && req.body.body);
    } catch (e) {
      return chatFail(res, e);
    }
    res.status(201).json({ message: chat.customerView(message) });
  }));

  app.post('/api/orders/:id/messages/read', ownerCsrf, session.middleware, wrap(async (req, res) => {
    const order = await findOrderForCustomer(req, res);
    if (!order) return;
    await chat.markRead(order.id, 'customer');
    res.json({ ok: true });
  }));

  // จ่ายออเดอร์ด้วยยอดเงินในบัญชี: เจ้าของออเดอร์เท่านั้น ตัดยอด + paid ในจังหวะเดียว แล้วคิวเติมเกมทำงานเองตาม event เดิม
  app.post('/api/orders/:id/pay-wallet', security.limits.notify, security.sameOriginOnly, session.middleware, wrap(async (req, res) => {
    if (!req.member) return fail(res, 401, 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ');
    res.set('Cache-Control', 'no-store');
    const order = await orders.find(req.params.id);
    if (!order || order.userId !== req.member.user.id) return fail(res, 404, 'ไม่พบออเดอร์ หรือลิงก์ไม่ถูกต้อง');
    try {
      await wallet.payOrder(order, req.member.user.id);
    } catch (e) {
      if (e instanceof wallet.WalletError) return fail(res, e.status, e.message);
      if (e instanceof orders.TransitionError && e.code !== 'not_found') {
        return fail(res, 409, 'ออเดอร์นี้ชำระไปแล้ว หรือไม่อยู่ในสถานะที่จ่ายได้');
      }
      return sendTransitionError(res, e);
    }
    res.json({ ok: true, balance: await wallet.balance(req.member.user.id) });
  }));

  // ---------- webhook ยืนยันการชำระเงิน ----------
  // ลายเซ็น x-payment-signature = HMAC-SHA256(body ทุกไบต์, PAYMENT_WEBHOOK_SECRET) แบบ hex → true ถ้าถูกต้อง
  const validSignature = (req) => {
    const sig = String(req.get('x-payment-signature') || '').trim().replace(/^sha256=/i, '').toLowerCase();
    const expected = crypto.createHmac('sha256', config.paymentWebhookSecret).update(req.rawBody || Buffer.alloc(0)).digest('hex');
    return /^[0-9a-f]{64}$/.test(sig) && crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  };

  app.post('/api/webhooks/payment', wrap(async (req, res) => {
    if (!config.webhookEnabled) return fail(res, 404, 'ไม่พบ API นี้');
    if (!validSignature(req)) return fail(res, 401, 'ลายเซ็นไม่ถูกต้อง');

    const b = req.body || {};
    const orderId = String(b.orderId ?? b.orderNumber ?? '').trim();
    const paymentRef = String(b.paymentRef ?? b.paymentReference ?? '').trim().slice(0, 100);
    const amount = Number(b.amount);
    if (!orderId || !paymentRef || !Number.isFinite(amount)) {
      return fail(res, 400, 'ต้องมี orderId, amount และ paymentRef');
    }

    const duplicate = () => res.json({ received: true, duplicate: true });
    if (await orders.findByPaymentRef(paymentRef)) return duplicate();
    const order = await orders.find(orderId);
    if (!order) return fail(res, 404, 'ไม่พบออเดอร์');

    if (satang(amount) !== satang(order.amount)) {
      adapters.sendAlert(`⚠️ ยอดโอนไม่ตรง: ${orderLine(order)} แต่ได้รับ ${baht(amount)} (ref ${paymentRef})`);
      return fail(res, 409, 'ยอดเงินไม่ตรงกับออเดอร์');
    }
    if (['paid', 'processing', 'completed'].includes(order.status)) return duplicate();
    if (!['pending_payment', 'paid_pending_review', 'expired'].includes(order.status)) {
      adapters.sendAlert(`🚨 ได้รับเงินของออเดอร์สถานะ "${order.status}" ต้องคืนเงินลูกค้า: ${orderLine(order)} (ref ${paymentRef})`);
      return fail(res, 409, `ออเดอร์อยู่ในสถานะ ${order.status} รับชำระไม่ได้`);
    }
    try {
      await orders.transition(order.id, 'paid', 'webhook', {
        from: ['pending_payment', 'paid_pending_review', 'expired'],
        patch: { paymentRef, paidAt: new Date().toISOString() },
      });
    } catch (e) {
      // ส่งซ้ำพร้อมกัน: อีกคำขอจ่ายไปก่อน / paymentRef ชน unique index
      if ((e instanceof orders.TransitionError && e.code === 'conflict') || isUniqueViolation(e)) return duplicate();
      throw e;
    }
    res.json({ received: true });
  }));

  // เงินเข้าบัญชีพร้อมเพย์ของร้าน (แอปอ่านแจ้งเตือนธนาคาร / payment gateway) → จับคู่กับการเติมเงินด้วยยอดรวมสตางค์
  // body {amount, ref, paidAt?} · ลายเซ็นแบบเดียวกับ /api/webhooks/payment
  app.post('/api/webhooks/bank-transfer', wrap(async (req, res) => {
    if (!config.webhookEnabled) return fail(res, 404, 'ไม่พบ API นี้');
    if (!validSignature(req)) return fail(res, 401, 'ลายเซ็นไม่ถูกต้อง');
    const b = req.body || {};
    const paidAt = Number.isFinite(Date.parse(b.paidAt)) ? new Date(Date.parse(b.paidAt)).toISOString() : null;
    let r;
    try {
      r = await topups.confirmTransfer({ amount: b.amount, ref: b.ref ?? b.paymentRef, paidAt });
    } catch (e) {
      if (e instanceof topups.TopupError) return fail(res, e.status, e.message);
      throw e;
    }
    // ไม่ตรงรายการไหน = รับทราบแล้ว (แจ้งแอดมินแล้ว) ไม่ต้องส่งซ้ำ
    res.status(r.status === 'credited' || r.status === 'duplicate' ? 200 : 202).json({ received: true, ...r });
  }));

  // ---------- callback จาก supplier (Lapakgaming) ----------
  // token ลับใน path (LAPAK_CALLBACK_TOKEN) ไม่ตรง → 404 · ไม่เชื่อ body: อ่านแค่ว่าเป็นออเดอร์ไหน แล้วเช็คสถานะจริงกับ API
  // ตอบ 200 เสมอเมื่อ token ถูก (แม้ไม่รู้จักออเดอร์) ไม่ให้ supplier ยิงซ้ำไม่หยุด · ยิงซ้ำได้ ไม่เติมซ้ำ (ไม่สั่งเติมจากที่นี่)
  app.post('/api/webhooks/supplier/lapakgaming/:token', security.limits.supplierCallback,
    express.urlencoded({ extended: false, limit: '50kb' }), wrap(async (req, res) => {
    const expected = config.supplierProvider === 'lapakgaming' ? config.lapakCallbackToken : '';
    if (!expected || !safeEqual(req.params.token, expected)) return fail(res, 404, 'ไม่พบ API นี้');
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const d = b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : {};
    const pick = (...keys) => {
      for (const k of keys) {
        const v = b[k] ?? d[k];
        if (typeof v === 'string' || typeof v === 'number') return String(v).trim().slice(0, 100);
      }
      return '';
    };
    const ref = pick('partner_reference_id', 'partner_reference', 'reference_id');
    const tid = pick('tid', 'transaction_id', 'trx_id');
    let result = 'ignored';
    if (ref || tid) {
      try {
        result = await jobs.confirmFromSupplier({ ref, tid });
      } catch (e) {
        console.error('callback supplier: เช็คสถานะไม่สำเร็จ:', e.message);
        result = 'error';
      }
      const orderId = ref ? ref.replace(/-\d{1,2}$/, '') : '';
      if (orderId && (await orders.find(orderId))) {
        await orders.audit({ orderId, action: 'supplier_callback', actor: 'webhook', note: `${ref || tid} → ${result}` });
      }
    }
    res.json({ received: true });
  }));

  // ---------- สมาชิก (/api/auth/*, /api/me/*) ----------
  authRoutes.mount(app);

  // ---------- admin API ----------
  const sessions = new Map(); // token -> expires
  const SESSION_MS = 8 * 60 * 60 * 1000;

  app.post('/api/admin/login', security.limits.login, (req, res) => {
    if (!safeEqual((req.body && req.body.password) || '', config.adminPassword)) {
      return fail(res, 401, 'รหัสผ่านไม่ถูกต้อง');
    }
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, Date.now() + SESSION_MS);
    res.json({ token });
  });

  function requireAdmin(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const exp = sessions.get(token);
    if (!exp || exp < Date.now()) {
      sessions.delete(token);
      return fail(res, 401, 'กรุณาเข้าสู่ระบบใหม่');
    }
    next();
  }

  app.post('/api/admin/logout', (req, res) => {
    sessions.delete((req.headers.authorization || '').replace(/^Bearer /, ''));
    res.json({ ok: true });
  });

  app.get('/api/admin/stats', requireAdmin, wrap(async (req, res) => {
    const { byStatus, revenueToday } = await orders.stats();
    res.json({
      byStatus,
      revenueToday,
      autoFulfill: config.autoFulfill,
      webhookEnabled: config.webhookEnabled,
      lookupEnabled: config.lookupEnabled,
    });
  }));

  app.get('/api/admin/orders', requireAdmin, wrap(async (req, res) => {
    const list = await orders.list({ status: text(req.query.status, 40), q: text(req.query.q, 100), limit: 500 });
    res.json(list.map(orders.adminView));
  }));

  app.get('/api/admin/orders/:id/audit', requireAdmin, wrap(async (req, res) => {
    if (!(await orders.find(req.params.id))) return fail(res, 404, 'ไม่พบออเดอร์');
    res.json(await orders.auditFor(req.params.id));
  }));

  app.post('/api/admin/orders/:id/status', requireAdmin, wrap(async (req, res) => {
    const { status, note } = req.body || {};
    try {
      const patch = status === 'paid' ? { paidAt: new Date().toISOString() } : undefined;
      await orders.transition(req.params.id, status, 'admin', { note: text(note, 200), patch });
    } catch (e) {
      return sendTransitionError(res, e);
    }
    // เข้าคิวที่นี่ด้วยเพื่อตอบได้แน่นอน (คิวกันงานซ้ำกับตัวฟัง event อยู่แล้ว)
    let queued = false;
    if (status === 'paid' && config.autoFulfill) queued = !!(await jobs.enqueueFulfill(req.params.id)).job;
    res.json({ ok: true, autoFulfillQueued: queued || !!(await jobs.activeJobFor(req.params.id)) });
  }));

  // สั่งเติมใหม่ผ่าน supplier
  app.post('/api/admin/orders/:id/retry', requireAdmin, wrap(async (req, res) => {
    if (!config.autoFulfill) {
      return fail(res, 400, config.supplierProvider === 'lapakgaming'
        ? 'ยังไม่ได้เปิดระบบเติมอัตโนมัติ (LAPAK_SECRET_KEY)'
        : 'ยังไม่ได้เปิดระบบเติมอัตโนมัติ (SUPPLIER_API_URL / SUPPLIER_API_KEY)');
    }
    const order = await orders.find(req.params.id);
    if (!order) return fail(res, 404, 'ไม่พบออเดอร์');
    if (!['paid', 'processing', 'refund_needed'].includes(order.status)) {
      return fail(res, 400, 'สั่งเติมใหม่ได้เฉพาะออเดอร์ที่ยืนยันยอดแล้ว กำลังเติม หรือรอคืนเงิน');
    }
    try {
      if (order.status === 'refund_needed') {
        await orders.transition(order.id, 'paid', 'admin', {
          from: 'refund_needed', note: text(req.body && req.body.note, 200) || 'สั่งเติมใหม่',
        });
      }
    } catch (e) {
      return sendTransitionError(res, e);
    }
    // supplier ที่เช็คสถานะได้: งานใหม่เช็คกับ supplier ก่อนสั่งเสมอ (กันเติมซ้ำ) — กดซ้ำระหว่างงานค้างได้งานเดิม
    const { job } = await jobs.enqueueFulfill(order.id, { manual: true });
    await orders.audit({ orderId: order.id, action: 'retry', actor: 'admin', note: `งาน ${job.id}` });
    res.json({ ok: true, autoFulfillQueued: true, jobId: job.id });
  }));

  // ---------- แชทในออเดอร์ (แอดมิน) ----------
  app.get('/api/admin/messages', requireAdmin, wrap(async (req, res) => res.json(await chat.inbox())));

  app.get('/api/admin/orders/:id/messages', requireAdmin, wrap(async (req, res) => {
    const order = await orders.find(req.params.id);
    if (!order) return fail(res, 404, 'ไม่พบออเดอร์');
    res.json({
      order: orders.adminView(order),
      ...chat.chatState(order),
      messages: (await chat.list(order.id)).map(chat.adminViewOf),
    });
  }));

  app.post('/api/admin/orders/:id/messages', requireAdmin, wrap(async (req, res) => {
    const order = await orders.find(req.params.id);
    if (!order) return fail(res, 404, 'ไม่พบออเดอร์');
    let message;
    try {
      message = await chat.sendFromAdmin(order, req.body && req.body.body);
    } catch (e) {
      return chatFail(res, e);
    }
    // audit แค่ว่าส่ง (ไม่เก็บเนื้อข้อความซ้ำใน audit)
    await orders.audit({ orderId: order.id, action: 'chat_reply', actor: 'admin', note: `ตอบแชท ${[...message.body].length} ตัวอักษร` });
    res.status(201).json({ message: chat.adminViewOf(message) });
  }));

  app.post('/api/admin/orders/:id/messages/read', requireAdmin, wrap(async (req, res) => {
    if (!(await orders.find(req.params.id))) return fail(res, 404, 'ไม่พบออเดอร์');
    res.json({ ok: true, read: await chat.markRead(req.params.id, 'admin') });
  }));

  // ---------- ยอดเงินลูกค้า ----------
  app.get('/api/admin/wallets', requireAdmin, wrap(async (req, res) => {
    const list = await wallet.listWallets({ q: text(req.query.q, 100), limit: 100 });
    res.json({ total: await wallet.total(), wallets: list.map(({ userId, email, balance, updatedAt }) => ({ userId, email, balance, updatedAt })) });
  }));

  // userId ต้องเป็นบัญชีที่มีอยู่จริง (ยังไม่ลบ)
  async function findMember(res, userId) {
    const user = /^[0-9a-f-]{36}$/i.test(userId) ? await repo.getUser(userId) : null;
    if (!user) fail(res, 404, 'ไม่พบบัญชีนี้');
    return user;
  }

  app.get('/api/admin/wallets/:userId', requireAdmin, wrap(async (req, res) => {
    const user = await findMember(res, req.params.userId);
    if (!user) return;
    res.json({ userId: user.id, email: user.email, balance: await wallet.balance(user.id), entries: await wallet.history(user.id, 100) });
  }));

  app.post('/api/admin/wallets/:userId/adjust', requireAdmin, wrap(async (req, res) => {
    const user = await findMember(res, req.params.userId);
    if (!user) return;
    const reason = text(req.body && req.body.reason, 200);
    if (reason.length < 3) return fail(res, 400, 'กรุณาใส่เหตุผลการปรับยอด');
    const amount = Number(req.body && req.body.amount);
    let r;
    try {
      r = await wallet.adjust(user.id, amount, reason);
    } catch (e) {
      if (e instanceof wallet.WalletError) return fail(res, e.status, e.code === 'insufficient' ? 'หักเกินยอดคงเหลือของลูกค้าไม่ได้' : e.message);
      throw e;
    }
    await orders.audit({ action: 'wallet_adjust', actor: 'admin', note: `${user.email} ${amount > 0 ? '+' : ''}${amount} · ${reason}` });
    res.json({ ok: true, balance: r.balance, entry: r.entry });
  }));

  // การเติมเงินที่ระบบภายนอกตอบไม่ชัด — แอดมินลองใหม่หรือปฏิเสธ
  const topupFail = (res, e) => {
    if (e instanceof topups.TopupError) return fail(res, e.status, e.message);
    throw e;
  };
  app.get('/api/admin/topups', requireAdmin, wrap(async (req, res) => res.json(await topups.listPending())));
  app.post('/api/admin/topups/:id/retry', requireAdmin, wrap(async (req, res) => {
    let r;
    try {
      r = await topups.retry(req.params.id);
    } catch (e) {
      return topupFail(res, e);
    }
    await orders.audit({ action: 'topup_retry', actor: 'admin', note: `${req.params.id} → ${r.status}` });
    res.json(r);
  }));
  // พร้อมเพย์: แอดมินเห็นเงินเข้าบัญชีแล้ว กดยืนยันให้เข้ายอดเอง
  app.post('/api/admin/topups/:id/approve', requireAdmin, wrap(async (req, res) => {
    let r;
    try {
      r = await topups.approve(req.params.id, 'admin');
    } catch (e) {
      return topupFail(res, e);
    }
    await orders.audit({ action: 'topup_approve', actor: 'admin', note: `${req.params.id} +${r.amount}` });
    res.json(r);
  }));

  // คูปองเติมเงิน
  const couponFail = (res, e) => {
    if (e instanceof coupons.CouponError) return fail(res, e.status, e.message);
    throw e;
  };
  app.get('/api/admin/coupons', requireAdmin, wrap(async (req, res) => res.json(await coupons.list())));
  app.post('/api/admin/coupons', requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    let list;
    try {
      list = await coupons.create({ amount: b.amount, count: b.count ?? 1, maxUses: b.maxUses ?? 1, expiresAt: b.expiresAt || null, note: b.note }, 'admin');
    } catch (e) {
      return couponFail(res, e);
    }
    await orders.audit({ action: 'coupon_create', actor: 'admin', note: `${list.length} ใบ × ฿${list[0].amount} (ใช้ได้ ${list[0].maxUses} ครั้ง/ใบ)` });
    res.status(201).json(list);
  }));
  app.post('/api/admin/coupons/:id/active', requireAdmin, wrap(async (req, res) => {
    const active = !!(req.body && req.body.active);
    let k;
    try {
      k = await coupons.setActive(req.params.id, active);
    } catch (e) {
      return couponFail(res, e);
    }
    await orders.audit({ action: active ? 'coupon_enable' : 'coupon_disable', actor: 'admin', note: k.id });
    res.json(k);
  }));

  app.post('/api/admin/topups/:id/reject', requireAdmin, wrap(async (req, res) => {
    const reason = text(req.body && req.body.reason, 200);
    try {
      await topups.reject(req.params.id, reason);
    } catch (e) {
      return topupFail(res, e);
    }
    await orders.audit({ action: 'topup_reject', actor: 'admin', note: `${req.params.id}${reason ? ` · ${reason}` : ''}` });
    res.json({ ok: true });
  }));

  // ออเดอร์ที่จ่ายด้วยยอดเงินแล้วเติมไม่สำเร็จ → คืนเข้ายอดเงินของลูกค้า
  app.post('/api/admin/orders/:id/refund-wallet', requireAdmin, wrap(async (req, res) => {
    const order = await orders.find(req.params.id);
    if (!order) return fail(res, 404, 'ไม่พบออเดอร์');
    if (order.paidWith !== 'wallet' || !order.userId) return fail(res, 400, 'คืนเข้ายอดเงินได้เฉพาะออเดอร์ที่จ่ายด้วยยอดเงิน');
    try {
      await wallet.refundOrder(order, text(req.body && req.body.note, 200));
    } catch (e) {
      return sendTransitionError(res, e);
    }
    res.json({ ok: true, balance: await wallet.balance(order.userId) });
  }));

  // ---------- supplier: สถานะ, ยอด deposit, IP ขาออก, จับคู่สินค้า ----------
  app.get('/api/admin/supplier', requireAdmin, wrap(async (req, res) => {
    const provider = suppliers.current();
    const out = {
      provider: provider.name,
      autoFulfill: config.autoFulfill,
      canCheck: !!provider.canCheck,
      balance: null,
    };
    if (provider.name === 'lapakgaming') {
      Object.assign(out, {
        baseUrl: config.lapakBaseUrl,
        isDev: config.lapakIsDev,
        countryCode: config.lapakCountryCode,
        callbackUrl: provider.callbackUrl(), // ไปกรอกในโปรไฟล์ reseller (มี token ลับ — แอดมินเท่านั้น)
        lowBalanceAlert: config.lapakLowBalanceAlert,
        proxy: !!config.lapakProxyUrl,
      });
      if (config.autoFulfill) {
        const b = await suppliers.balance({ fresh: req.query.fresh === '1' });
        out.balance = b.value ? { ...b.value, checkedAt: new Date(b.at).toISOString() } : { error: b.error };
      }
    }
    res.json(out);
  }));

  // IP ขาออกปัจจุบัน → เอาไปกรอก whitelist ที่ Lapakgaming
  app.get('/api/admin/outbound-ip', requireAdmin, wrap(async (req, res) => {
    try {
      res.json(await suppliers.outboundIp({ fresh: req.query.fresh === '1' }));
    } catch (e) {
      fail(res, 502, `ดู IP ขาออกไม่ได้: ${e.message}`);
    }
  }));

  // รายการสินค้าของ supplier สำหรับเกมนี้ (กรองตามชื่อเกม + LAPAK_COUNTRY_CODE)
  app.get('/api/admin/supplier/products', requireAdmin, wrap(async (req, res) => {
    const provider = suppliers.current();
    if (provider.name !== 'lapakgaming' || !config.autoFulfill) {
      return fail(res, 400, 'ใช้ได้เมื่อตั้ง SUPPLIER_PROVIDER=lapakgaming และ LAPAK_SECRET_KEY');
    }
    const game = await catalog.findGame(text(req.query.game, 40), { includeInactive: true });
    if (!game) return fail(res, 404, 'ไม่พบเกมนี้');
    try {
      res.json({ game: game.slug, countryCode: config.lapakCountryCode, products: await provider.listProducts({ game }) });
    } catch (e) {
      fail(res, 502, `ดึงรายการสินค้าไม่สำเร็จ: ${e.message}`);
    }
  }));

  // จับคู่แพ็กเกจของเรากับสินค้า supplier: เก็บ code ใน sku + ราคาทุนจริง (บาท → อัปเดต cost ด้วย) · { clear: true } = ยกเลิกจับคู่
  app.post('/api/admin/games/:slug/packages/:id/supplier', requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const games = await catalog.getGames();
    const game = games.find((g) => g.slug === req.params.slug);
    const pkg = game && (game.packages || []).find((p) => p.id === req.params.id);
    if (!pkg) return fail(res, 404, 'ไม่พบแพ็กเกจนี้');
    const provider = suppliers.current().name;
    let note;
    if (b.clear === true) {
      for (const k of ['supplier', 'supplierPrice', 'supplierCurrency', 'supplierGroup', 'supplierCountry']) delete pkg[k];
      note = `${game.name} · ${pkg.name}: ยกเลิกจับคู่สินค้า`;
    } else {
      const code = text(b.code, 100);
      const price = Number(b.price);
      const currency = text(b.currency, 10).toUpperCase();
      if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(code)) return fail(res, 400, 'product code ไม่ถูกต้อง');
      if (!Number.isFinite(price) || price < 0) return fail(res, 400, 'ราคาทุนต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป');
      Object.assign(pkg, { sku: code, supplier: provider, supplierPrice: price, supplierCurrency: currency });
      const group = text(b.groupProduct, 100);
      const country = text(b.countryCode, 10);
      if (group) pkg.supplierGroup = group; else delete pkg.supplierGroup;
      if (country) pkg.supplierCountry = country; else delete pkg.supplierCountry;
      if (currency === 'THB') pkg.cost = price;
      note = `${game.name} · ${pkg.name} → ${code} (${price} ${currency || '?'})`;
    }
    const error = catalog.validateGames(games);
    if (error) return fail(res, 400, error);
    await catalog.saveGames(games);
    await orders.audit({ action: 'package_supplier', actor: 'admin', note });
    res.json(pkg);
  }));

  app.get('/api/admin/games', requireAdmin, wrap(async (req, res) => res.json(await catalog.getGames())));

  app.put('/api/admin/games', requireAdmin, wrap(async (req, res) => {
    const error = catalog.validateGames(req.body);
    if (error) return fail(res, 400, error);
    await catalog.saveGames(req.body);
    await orders.audit({ action: 'games_update', actor: 'admin', note: `${req.body.length} เกม` });
    res.json({ ok: true });
  }));

  // ---------- รูปเกม (อัปโหลดจากหลังบ้าน) ----------
  // body = ไบต์ของไฟล์ตรง ๆ (application/octet-stream) ≤ 300 KB — ไม่ใช้ multipart ไม่ต้องเพิ่ม dependency
  // ชนิดไฟล์ดูจาก magic bytes เท่านั้น ไม่เชื่อชื่อไฟล์/content-type ที่ส่งมา
  app.get('/api/admin/game-covers', requireAdmin, wrap(async (req, res) => res.json(await covers.list())));

  app.put('/api/admin/games/:slug/cover', requireAdmin, express.raw({ type: () => true, limit: '1mb' }), wrap(async (req, res) => {
    const game = await catalog.findGame(req.params.slug, { includeInactive: true });
    if (!game) return fail(res, 404, 'ไม่พบเกมนี้');
    // ส่งมาเป็น JSON (ตัวแปลง JSON ของทั้งแอปอ่านไปก่อนแล้ว) → ไม่ใช่ไฟล์รูป
    if (!Buffer.isBuffer(req.body)) return fail(res, 400, 'ส่งไฟล์รูปเป็นไบต์ของไฟล์ (Content-Type: application/octet-stream)');
    let info;
    try {
      info = await covers.save(game.slug, req.body);
    } catch (e) {
      if (e instanceof covers.CoverError) return fail(res, e.status, e.message);
      throw e;
    }
    await orders.audit({ action: 'game_cover', actor: 'admin', note: `${game.name} (${game.slug}): อัปโหลดรูป ${info.mime} ${Math.ceil(info.size / 1024)} KB` });
    res.json(info);
  }));

  app.delete('/api/admin/games/:slug/cover', requireAdmin, wrap(async (req, res) => {
    if (!covers.SLUG_RE.test(req.params.slug) || !(await covers.remove(req.params.slug))) return fail(res, 404, 'เกมนี้ยังไม่มีรูป');
    await orders.audit({ action: 'game_cover_delete', actor: 'admin', note: `${req.params.slug}: ลบรูปเกม` });
    res.json({ ok: true });
  }));

  // สวิตช์ต่อเกม: เปิด/ปิดขาย และ "เร็ว ๆ นี้" (ไม่ต้องแก้ JSON เอง) · body { active?, comingSoon? } เป็น boolean
  app.post('/api/admin/games/:slug/flags', requireAdmin, wrap(async (req, res) => {
    const b = req.body || {};
    const flags = {};
    for (const k of ['active', 'comingSoon']) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== 'boolean') return fail(res, 400, `${k} ต้องเป็น true หรือ false`);
      flags[k] = b[k];
    }
    if (!Object.keys(flags).length) return fail(res, 400, 'ต้องส่ง active หรือ comingSoon');
    const games = await catalog.getGames();
    const game = games.find((g) => g.slug === req.params.slug);
    if (!game) return fail(res, 404, 'ไม่พบเกมนี้');
    const changes = [];
    if ('active' in flags && (game.active !== false) !== flags.active) changes.push(flags.active ? 'เปิดขาย' : 'ปิดขาย');
    if ('comingSoon' in flags && (game.comingSoon === true) !== flags.comingSoon) {
      changes.push(flags.comingSoon ? 'แสดง "เร็ว ๆ นี้"' : 'ซ่อน "เร็ว ๆ นี้"');
    }
    Object.assign(game, flags);
    if (changes.length) {
      await catalog.saveGames(games);
      await orders.audit({ action: 'game_flags', actor: 'admin', note: `${game.name} (${game.slug}): ${changes.join(', ')}` });
    }
    res.json({ slug: game.slug, active: game.active !== false, comingSoon: game.comingSoon === true });
  }));

  // ---------- error handler ----------
  app.use('/api', (req, res) => fail(res, 404, 'ไม่พบ API นี้'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return fail(res, 400, 'รูปแบบข้อมูลไม่ถูกต้อง');
    if (err.type === 'entity.too.large') return fail(res, 413, 'ข้อมูลมีขนาดใหญ่เกินไป');
    // log แค่ชนิด/ข้อความ/stack — ไม่พิมพ์ทั้ง object (error ของ PostgreSQL มี detail ที่อาจมีอีเมล/ข้อมูลลูกค้า)
    // และใช้ req.path ไม่ใช่ originalUrl (query มี ?t=token ของออเดอร์)
    console.error(`❌ ${req.method} ${req.path}: ${err && err.stack ? err.stack : String(err)}`);
    if (res.headersSent) return res.end();
    fail(res, 500, 'เกิดข้อผิดพลาดในระบบ ลองใหม่อีกครั้ง');
  });

  return app;
}

module.exports = { createApp };
