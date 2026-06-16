# 🎯 Apex Tracker · 在线战绩查询

输入玩家 ID，一键查询 Apex Legends 战绩 + 追踪传家宝进度。

## 🚀 部署步骤（3 步上线）

### 1. 获取免费 API Key（2 分钟）
去 **[tracker.gg/developers](https://tracker.gg/developers)** 注册 → 创建应用 → 拿到 API Key
> 免费额度：每月 10 万次，个人/小社区足够用

### 2. 填入 Key
编辑 `server.js` 第 12 行，或设置环境变量：
```bash
export TRN_API_KEY="你的APIKey"
```

### 3. 启动
```bash
node server.js
```
浏览器打开 `http://localhost:3000`，任何人访问都能直接查询，无需各自拿 Key。

---

## 🛠 架构说明

```
用户浏览器 ──→ http://localhost:3000/api/stats/平台/ID
                      │
                      ├─ 缓存命中 → 直接返回 (5 分钟 TTL)
                      └─ 缓存未命中 → TRN API → 存入缓存 → 返回
```

| 特性 | 说明 |
|------|------|
| 🔒 API Key | 储存在服务端，用户看不到 |
| ⚡ 缓存 | 同一玩家 5 分钟内重复查询不消耗额度 |
| 🛡 限流 | 每 IP 每分钟最多 20 次请求 |
| 🌍 公开使用 | 任何人打开网页就能查 |

## 📦 部署到公网

想让别人也能用？部署到免费平台即可：
- **Railway / Render**：拖进去就跑，免费额度够用
- **VPS**：`node server.js &` 或配合 `pm2` / `nginx`

## ⚠ 注意事项

- 传家宝开箱计数 EA 未开放 API，需用户在页面手动 +1 同步
- 部分玩家设置了战绩隐私，可能查不到历史对局
- 数据来源于 Tracker Network，版权归其所有
