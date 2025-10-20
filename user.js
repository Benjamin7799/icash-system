const express = require('express');
const router = express.Router();
const { requireUser } = require('./_auth');
const { getCards, setCards, getUsers, setUsers } = require('./_db');

// 用户注册（无需鉴权）
router.post('/register', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const u = String(username).trim();
  const p = String(password).trim();
  if (!u || !p) return res.status(400).json({ ok: false, error: 'missing_fields' });
  if (u.length < 3 || u.length > 32) return res.status(400).json({ ok: false, error: 'bad_username_length' });
  if (p.length < 6 || p.length > 64) return res.status(400).json({ ok: false, error: 'bad_password_length' });
  if (!/^[A-Za-z0-9._-]+$/.test(u)) return res.status(400).json({ ok: false, error: 'bad_username_chars' });
  const users = getUsers();
  if (users.some(x => String(x.username).toLowerCase() === u.toLowerCase())) {
    return res.status(409).json({ ok: false, error: 'user_exists' });
  }
  const newUser = { username: u, password: p, role: 'user', regAt: new Date().toISOString() };
  setUsers(users.concat([newUser]));
  res.json({ ok: true, user: { username: newUser.username, role: newUser.role } });
});

 // 所有 /api/user 路由需要用户鉴权
 router.use(requireUser);

 // 工具：生成唯一订单号与卡密ID
 function genOrderId() {
   const ts = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
   const rnd = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
   return `ORD-${ts}-${rnd}`;
 }
 function genCardId(orderId, idx) {
   const rnd = Math.floor(Math.random() * 100000).toString().padStart(5, '0');
   return `CARD-${orderId.split('-').slice(-1)[0]}-${idx + 1}-${rnd}`;
 }

 // 计算用户未完成订单数量（按 orderId 去重）
 function countActiveOrders(username, items) {
   const byOrder = new Map();
   items.filter(x => (x.user === username || x.userId === username)).forEach(x => {
     const key = x.orderId || `NOORDER-${x.id}`; // 兼容旧数据
     const arr = byOrder.get(key) || [];
     arr.push(x);
     byOrder.set(key, arr);
   });
   let active = 0;
   byOrder.forEach(arr => {
     const hasInProgress = arr.some(a => a.status === 'pending' || a.status === 'processing');
     const allFinished = arr.every(a => a.status === 'completed' || a.status === 'failed');
     const confirmed = arr.every(a => a.confirmed === true);
     if (!allFinished || !confirmed) active += 1; // 未全部完成或未确认视为未完成订单
   });
   return active;
 }

 // 获取当前用户的卡密记录（仅返回本用户）
 router.get('/cards', (req, res) => {
   const username = req.user.username;
   const items = getCards().filter(x => x.user === username || x.userId === username);
   res.json({ ok: true, items });
 });

 // 提交卡密（最多10张，金额 100~10000，步长100）
 router.post('/cards', (req, res) => {
   const username = req.user.username;
   let { amount, codes, source } = req.body || {};
   amount = Number(amount);
   codes = Array.isArray(codes) ? codes.map(c => String(c).trim()).filter(Boolean) : [];
   source = typeof source === 'string' ? source : undefined;

   if (!Number.isFinite(amount) || amount < 100 || amount > 10000 || amount % 100 !== 0) {
     return res.status(400).json({ ok: false, error: 'bad_amount' });
   }
   if (!codes.length || codes.length > 10) {
     return res.status(400).json({ ok: false, error: 'bad_codes_count' });
   }

   const items = getCards();
   const activeCount = countActiveOrders(username, items);
   if (activeCount >= 2) {
     return res.status(400).json({ ok: false, error: 'limit_active_orders', activeCount });
   }

   const orderId = genOrderId();
   const createdAt = new Date().toISOString();
   const profitRate = 0.08; // 8%

   const newItems = codes.map((code, idx) => ({
     id: genCardId(orderId, idx),
     orderId,
     user: username,
     userId: username,
     code,
     amount,
     status: 'pending',
     progress: 0,
     confirmed: false,
     createdAt,
     expectedPayout: Math.round(amount * (1 + profitRate) * 100) / 100,
     source: source || 'manual',
   }));

   setCards(items.concat(newItems));
   res.json({ ok: true, orderId, count: newItems.length, items: newItems });
 });

 // 用户确认收款：将该订单标记为已确认（仅当订单无进行中项）
 router.post('/confirm/:orderId', (req, res) => {
   const username = req.user.username;
   const { orderId } = req.params;
   const items = getCards();
   const mine = items.filter(x => (x.user === username || x.userId === username) && x.orderId === orderId);
   if (mine.length === 0) return res.status(404).json({ ok: false, error: 'order_not_found' });

   const hasInProgress = mine.some(a => a.status === 'pending' || a.status === 'processing');
   if (hasInProgress) return res.status(400).json({ ok: false, error: 'not_completed' });

   mine.forEach(a => { a.confirmed = true; a.confirmedAt = new Date().toISOString(); });
   setCards(items);
   res.json({ ok: true, orderId });
 });

 // 用户打款信息
 router.get('/payout', (req, res) => {
   const username = req.user.username;
   const users = getUsers();
   const u = users.find(x => x.username === username) || {};
   res.json({ ok: true, payout: {
     binanceId: u.binanceId || '00000000',
     name: u.name || '未设置',
     email: u.email || 'user@example.com',
     rate: 0.08,
   }});
 });

 // 新增：用户账户余额（总金额、可提现、冻结）
 router.get('/balance', (req, res) => {
   const username = req.user.username;
   const users = getUsers();
   const u = users.find(x => x.username === username) || {};
   const items = getCards().filter(x => x.user === username || x.userId === username);
   // 按订单聚合，累计已打款金额（仅用订单级 paidAmount）
   const byOrder = new Map();
   (items || []).forEach(x => {
     const k = x.orderId || `NO-${x.id}`;
     const arr = byOrder.get(k) || [];
     arr.push(x);
     byOrder.set(k, arr);
   });
   let sumPaid = 0;
   byOrder.forEach(arr => {
     const paid = !!arr[0]?.paid;
     const paidAmount = Number(arr[0]?.paidAmount);
     if (paid && Number.isFinite(paidAmount)) sumPaid += paidAmount;
   });
   const baseAmount = Number(u.baseAmount || 0);
   const frozenAmount = Number(u.frozenAmount || 0);
   const withdrawableAmount = Number(u.withdrawableAmount || 0);
   const total = Math.round((baseAmount + sumPaid) * 100) / 100;
   res.json({ ok: true, balance: {
     total,
     withdrawable: Math.round(withdrawableAmount * 100) / 100,
     frozen: Math.round(frozenAmount * 100) / 100,
     base: Math.round(baseAmount * 100) / 100,
     sumPaid: Math.round(sumPaid * 100) / 100,
   }});
 });
 // 用户统计：返回完成订单的汇总与图表数据（优先使用已打款金额）
 router.get('/stats', (req, res) => {
   const username = req.user.username;
   const all = getCards().filter(x => x.user === username || x.userId === username);
   const items = all.filter(x => x.status === 'completed');

   // 按订单聚合，使用订单级提交金额与打款金额
   const byOrder = new Map();
   items.forEach(x => {
     const k = x.orderId || `NO-${x.id}`;
     const arr = byOrder.get(k) || [];
     arr.push(x);
     byOrder.set(k, arr);
   });
   let totalSubmitted = 0;
   let totalPayout = 0;
   byOrder.forEach(arr => {
     const submitted = arr.reduce((s, it) => s + (Number(it.amount) || 0), 0);
     const paidAmount = arr[0] && Number(arr[0].paidAmount);
     const payout = Number.isFinite(paidAmount) ? paidAmount : arr.reduce((s, it) => s + (Number(it.expectedPayout) || 0), 0);
     totalSubmitted += submitted;
     totalPayout += payout;
   });
   const totalProfit = Math.round((totalPayout - totalSubmitted) * 100) / 100;
   const avgRate = totalSubmitted > 0 ? Math.round((totalPayout / totalSubmitted) * 10000) / 10000 : 0; // 小数比率

   // 按天聚合（完成金额）
   const byDay = new Map();
   items.forEach(x => {
     const dstr = (x.completedAt || x.createdAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
     const agg = byDay.get(dstr) || { date: dstr, amount: 0 };
     agg.amount += Number(x.amount) || 0;
     byDay.set(dstr, agg);
   });
   const dailyData = Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));

   // 兼容旧前端字段，series与breakdown仍按 expectedPayout 统计
   const legacySeries = items.reduce((map, x) => {
     const dstr = (x.completedAt || x.createdAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
     const agg = map.get(dstr) || { date: dstr, submitted: 0, payout: 0, profit: 0, count: 0 };
     agg.submitted += Number(x.amount) || 0;
     agg.payout += Number(x.expectedPayout) || 0;
     agg.profit = Math.round((agg.payout - agg.submitted) * 100) / 100;
     agg.count += 1;
     map.set(dstr, agg);
     return map;
   }, new Map());
   const series = Array.from(legacySeries.values()).sort((a,b)=>a.date.localeCompare(b.date));
   const buckets = new Map();
   items.forEach(x => {
     const a = Number(x.amount) || 0;
     const b = a < 500 ? '100-400' : a < 1000 ? '500-900' : a < 5000 ? '1000-4900' : '5000-10000';
     const cur = buckets.get(b) || { bucket: b, count: 0, submitted: 0, payout: 0 };
     cur.count += 1; cur.submitted += a; cur.payout += Number(x.expectedPayout) || 0;
     buckets.set(b, cur);
   });
   const breakdown = Array.from(buckets.values());

   res.json({ ok: true, totalSubmitted, totalCompleted: items.reduce((s, x) => s + (Number(x.amount) || 0), 0), totalProfit, avgRate, dailyData, summary: { totalSubmitted, totalPayout, totalProfit, avgRate: Math.round(avgRate*10000)/100 }, series, breakdown });
 });

 // 用户资料：读取当前用户资料
 router.get('/profile', (req, res) => {
   const users = getUsers();
   const u = users.find(x => x.username === req.user.username) || {};
   res.json({ ok: true, profile: {
     username: u.username,
     name: u.name || '',
     email: u.email || '',
     binanceId: u.binanceId || '',
     role: u.role || 'user',
   }});
 });

 // 用户资料更新：允许更新 name/email/binanceId
 router.patch('/profile', (req, res) => {
   let { name, email, binanceId } = req.body || {};
   name = typeof name === 'string' ? name.trim() : undefined;
   email = typeof email === 'string' ? email.trim() : undefined;
   binanceId = typeof binanceId === 'string' ? binanceId.trim() : undefined;

   if (name !== undefined && (name.length < 1 || name.length > 64)) {
     return res.status(400).json({ ok: false, error: 'bad_name_length' });
   }
   if (email !== undefined && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
     return res.status(400).json({ ok: false, error: 'bad_email' });
   }
   if (binanceId !== undefined && !/^[A-Za-z0-9]{4,64}$/.test(binanceId)) {
     return res.status(400).json({ ok: false, error: 'bad_binance_id' });
   }

   const users = getUsers();
   const idx = users.findIndex(x => x.username === req.user.username);
   if (idx === -1) return res.status(404).json({ ok: false, error: 'user_not_found' });
   const cur = users[idx];
   if (name !== undefined) cur.name = name;
   if (email !== undefined) cur.email = email;
   if (binanceId !== undefined) cur.binanceId = binanceId;
   setUsers(users);
   res.json({ ok: true, profile: {
     username: cur.username,
     name: cur.name || '',
     email: cur.email || '',
     binanceId: cur.binanceId || '',
     role: cur.role || 'user',
   }});
 });
 module.exports = router;