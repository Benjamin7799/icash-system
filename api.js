const express = require('express');
const router = express.Router();
const { getUsers } = require('./_db');
const { signToken, setAuthCookie, clearAuthCookie, readAuth } = require('./_auth');

// 登录接口：用户名 + 密码，设置 Cookie 并返回角色
router.post('/login', (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const users = getUsers();
  const user = users.find(u => u.username === username && u.password === password);
  if (!user) return res.status(401).json({ ok: false, error: 'invalid_credentials' });
  const token = signToken({ username: user.username, role: user.role });
  setAuthCookie(res, token);
  res.json({ ok: true, role: user.role });
});

// 注销
router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

// 当前用户信息
router.get('/me', (req, res) => {
  const user = readAuth(req);
  if (!user) return res.json({ ok: false });
  res.json({ ok: true, user });
});

module.exports = router;