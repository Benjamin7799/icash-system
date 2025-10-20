const path = require('path');
const express = require('express');
const app = express();

// 基础中间件
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 静态资源：托管前端打包产物
// 静态资源：支持开发模式直接服务 src
const staticRoot = path.join(__dirname, 'frontend', process.env.DEV ? 'src' : 'dist');
app.use(express.static(staticRoot, { index: 'index.html' }));

// 直达页面路由（友好路径）
app.get('/', (req, res) => {
  res.sendFile(path.join(staticRoot, 'index.html'));
});
// 用户端
app.get('/user', (req, res) => {
  // 兼容：/user 重定向到登录页
  res.redirect('/user/login');
});
app.get('/user/login', (req, res) => {
  res.sendFile(path.join(staticRoot, 'user', 'login.html'));
});
app.get('/user/dashboard', (req, res) => {
  res.sendFile(path.join(staticRoot, 'user', 'dashboard.html'));
});
// 管理端
app.get('/admin', (req, res) => {
  res.sendFile(path.join(staticRoot, 'admin', 'index.html'));
});

// API 路由
app.use('/api', require('./routes/api'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/user', require('./routes/user'));

// 兜底处理（前端 history 路由可选）
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.status(404).send('Not Found');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('Server listening at http://localhost:' + PORT + '/');
});