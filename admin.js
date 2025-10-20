const express = require('express');
const router = express.Router();
const { requireAdmin } = require('./_auth');
const { getCards, setCards, getUsers, setUsers } = require('./_db');

// 管理员鉴权
router.use(requireAdmin);

// 列出注册用户信息（username, name, email, binanceId, role, regAt）
router.get('/users', (req, res) => {
  const users = getUsers();
  res.json({ ok: true, users: users.map(u => ({
    username: u.username,
    role: u.role || 'user',
    name: u.name || '',
    email: u.email || '',
    binanceId: u.binanceId || '',
    baseAmount: Number(u.baseAmount || 0),
    withdrawableAmount: Number(u.withdrawableAmount || 0),
    frozenAmount: Number(u.frozenAmount || 0),
  })) });
});

// 新增：更新用户金额（总额依赖计算 = base + 已打款金额）
router.patch('/user/:username/balance', (req, res) => {
  const target = String(req.params.username || '').trim();
  let { baseAmount, withdrawableAmount, frozenAmount } = req.body || {};
  const users = getUsers();
  const idx = users.findIndex(x => x.username === target);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'user_not_found' });
  const cur = users[idx];
  function toNum(v) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
  }
  const baseN = toNum(baseAmount);
  const withdrawN = toNum(withdrawableAmount);
  const frozenN = toNum(frozenAmount);
  if (baseN !== undefined) cur.baseAmount = baseN;
  if (withdrawN !== undefined) cur.withdrawableAmount = withdrawN;
  if (frozenN !== undefined) cur.frozenAmount = frozenN;
  setUsers(users);

  // 计算总额（base + 已打款）
  const items = getCards().filter(x => x.user === target || x.userId === target);
  const byOrder = new Map();
  items.forEach(x => {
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
  const total = Math.round(((Number(cur.baseAmount || 0)) + sumPaid) * 100) / 100;
  res.json({ ok: true, user: {
    username: cur.username,
    baseAmount: Number(cur.baseAmount || 0),
    withdrawableAmount: Number(cur.withdrawableAmount || 0),
    frozenAmount: Number(cur.frozenAmount || 0),
    total,
  }});
});
// 列出卡密提交（可选按用户过滤：?user=用户名 或 ?userId=用户名）
router.get('/cards', (req, res) => {
  const items = getCards();
  const { user, userId } = req.query || {};
  const key = user || userId;
  const filtered = key ? items.filter(x => x.user === key || x.userId === key) : items;
  res.json({ ok: true, items: filtered });
});

// 更新卡密状态或进度
router.patch('/cards/:id', (req, res) => {
  const id = req.params.id;
  let { status, progress } = req.body || {};
  const items = getCards();
  const idx = items.findIndex(x => x.id === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'not_found' });

  if (typeof status === 'string') {
    const allowed = ['pending', 'processing', 'completed', 'failed'];
    if (!allowed.includes(status)) return res.status(400).json({ ok: false, error: 'bad_status' });
    items[idx].status = status;
    if (status === 'completed') {
      items[idx].progress = 100;
      items[idx].completedAt = new Date().toISOString();
    }
    if (status === 'failed') {
      items[idx].progress = 100;
      items[idx].failedAt = new Date().toISOString();
    }
    if (status === 'processing') {
      items[idx].processingAt = items[idx].processingAt || new Date().toISOString();
    }
  }

  if (typeof progress === 'number') {
    progress = Math.max(0, Math.min(100, Math.round(progress)));
    items[idx].progress = progress;
  }
  setCards(items);
  res.json({ ok: true, item: items[idx] });
});

// 完成打款：按订单号标记 paid，写入 paidAt，并将该订单所有卡密标记为 completed/100%
router.patch('/payout/:orderId', (req, res) => {
  const orderId = req.params.orderId;
  let { paid, paidAt, paidAmount } = req.body || {};
  const items = getCards();
  const nowIso = new Date().toISOString();
  const targetPaidAt = paidAt ? new Date(paidAt).toISOString() : nowIso;
  const targetPaid = paid === undefined ? true : !!paid;
  const amountNum = paidAmount !== undefined ? Number(paidAmount) : undefined;
  if (amountNum !== undefined && (!Number.isFinite(amountNum) || amountNum < 0)) {
    return res.status(400).json({ ok: false, error: 'bad_paid_amount' });
  }

  let count = 0;
  for (const it of items) {
    if (it.orderId === orderId) {
      it.paid = targetPaid;
      it.paidAt = targetPaidAt;
      if (amountNum !== undefined) it.paidAmount = amountNum; // 记录订单级打款总额
      it.status = 'completed';
      it.progress = 100;
      it.completedAt = it.completedAt || nowIso;
      count++;
    }
  }
  setCards(items);
  res.json({ ok: true, orderId, updatedCount: count });
});

// 订单统计与理论分析：后台打款金额/提交金额 得出平均利润率与总利润
router.get('/stats', (req, res) => {
  const items = getCards();
  // 仅统计有订单号的记录，按订单聚合
  const byOrder = new Map();
  (items || []).forEach(x => {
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
  res.json({ ok: true, totalSubmitted, totalPayout, totalProfit, avgRate });
});
module.exports = router;