// ── Apex Tracker · 生产级后端 ──
// 加载 .env 文件（仅本地开发用，生产环境直接用 Railway 环境变量）
try {
  const envFile = require('fs').readFileSync(require('path').join(__dirname, '.env'), 'utf-8');
  envFile.split('\n').forEach(line => {
    const m = line.match(/^\s*([^#=]+?)\s*=\s*(.+?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  });
} catch (_) {}

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// ═══════════ CONFIG ═══════════
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.APEX_API_KEY || '';

const CACHE_TTL = 5 * 60 * 1000;   // 缓存 5 分钟
const RATE_LIMIT = 20;             // 每 IP 每分钟上限
const RATE_WINDOW = 60 * 1000;

// 平台映射: 前端标识 → Mozambiquehe.re 标识
const PLAT_MAP = { origin: 'PC', xbl: 'X1', psn: 'PS4' };

// ═══════════ CACHE ═══════════
const cache = new Map();
function cacheGet(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.time > CACHE_TTL) { cache.delete(key); return null; }
  return e.data;
}
function cacheSet(key, data) {
  cache.set(key, { data, time: Date.now() });
  if (cache.size > 5000) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].time - b[1].time)[0];
    if (oldest) cache.delete(oldest[0]);
  }
}

// ═══════════ RATE LIMITER ═══════════
const rateMap = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of rateMap) if (now - e.reset > RATE_WINDOW) rateMap.delete(ip);
}, 60000);
function checkRate(ip) {
  const now = Date.now();
  let e = rateMap.get(ip);
  if (!e || now - e.reset > RATE_WINDOW) { e = { count: 0, reset: now }; rateMap.set(ip, e); }
  e.count++;
  return e.count <= RATE_LIMIT;
}

// ═══════════ MIME ═══════════
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// ═══════════ STATIC ═══════════
function serveStatic(req, res) {
  let fp = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  fp = path.normalize(fp).replace(/^(\.\.[\/\\])+/, '');
  fp = path.join(__dirname, fp);
  const ext = path.extname(fp);
  fs.readFile(fp, (err, data) => {
    if (err) {
      fs.readFile(path.join(__dirname, 'index.html'), (e2, d2) => {
        res.writeHead(e2 ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(e2 ? '404' : d2);
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain', 'Cache-Control': 'public, max-age=3600' });
    res.end(data);
  });
}

// ═══════════ API: 战绩查询 ═══════════
function proxyStats(req, res, platform, username) {
  const cacheKey = `stats:${platform}:${username.toLowerCase()}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Cache': 'HIT',
      'X-Cache-Age': Math.round((Date.now() - cached._cachedAt) / 1000) + 's',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(JSON.stringify(cached));
  }

  if (!API_KEY) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ error: '服务器未配置 API Key' }));
  }

  const mozPlat = PLAT_MAP[platform] || 'PC';
  const apiPath = `/bridge?platform=${mozPlat}&player=${encodeURIComponent(username)}&auth=${API_KEY}&merge=true`;

  const opts = { hostname: 'api.mozambiquehe.re', path: apiPath, headers: {}, timeout: 15000 };

  https.get(opts, (apiRes) => {
    let body = '';
    apiRes.on('data', c => body += c);
    apiRes.on('end', () => {
      const sc = apiRes.statusCode;
      if (sc === 200) {
        try {
          const data = JSON.parse(body);
          data._cachedAt = Date.now();
          cacheSet(cacheKey, data);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'MISS', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify(data));
        } catch (e) {
          res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ error: '数据解析失败' }));
        }
      } else if (sc === 404) {
        res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'PLAYER_NOT_FOUND', trnFallback: '/api/trn/' + platform + '/' + encodeURIComponent(username) }));
      } else if (sc === 401 || sc === 403) {
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'API Key 无效' }));
      } else {
        console.error(`[API] ${sc} for ${username}: ${body.substring(0, 300)}`);
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: `上游错误 (${sc})` }));
      }
    });
  }).on('error', () => {
    res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: '上游连接失败' }));
  }).on('timeout', function() { this.destroy();
    res.writeHead(504, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: '上游超时' }));
  });
}

// ═══════════ API: 代理 TRN（浏览器直连被拦时的服务端兜底） ═══════════
function proxyTRN(req, res, platform, username) {
  const TRN_KEY = process.env.TRN_API_KEY || '';
  if (!TRN_KEY) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ error: 'TRN API Key 未配置' }));
  }

  const options = {
    hostname: 'public-api.tracker.gg',
    path: `/v2/apex/standard/profile/${platform}/${encodeURIComponent(username)}`,
    headers: { 'TRN-Api-Key': TRN_KEY, 'Accept': 'application/json' },
    timeout: 15000,
  };

  https.get(options, (apiRes) => {
    let body = '';
    apiRes.on('data', c => body += c);
    apiRes.on('end', () => {
      if (apiRes.statusCode === 200) {
        try {
          const data = JSON.parse(body);
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'MISS', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify(data));
        } catch (e) {
          res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ error: 'TRN 数据解析失败' }));
        }
      } else {
        res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ error: 'TRN_API_BLOCKED', message: `TRN 返回 ${apiRes.statusCode}` }));
      }
    });
  }).on('error', () => {
    res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: 'TRN_API_BLOCKED', message: '无法连接 TRN API' }));
  });
}

// ═══════════ ROUTER ═══════════
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }
  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ status: 'ok', uptime: Math.round(process.uptime()), cacheSize: cache.size, apiKeyConfigured: !!API_KEY }));
  }
  const m = pathname.match(/^\/api\/stats\/(origin|xbl|psn)\/(.+)$/);
  if (m) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '?';
    if (!checkRate(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ error: '请求太频繁，请稍后' }));
    }
    console.log(`[${new Date().toLocaleTimeString()}] ${ip} → ${m[1]}/${m[2]}`);
    return proxyStats(req, res, m[1], decodeURIComponent(m[2]));
  }
  // API: TRN 降级查询
  const trnMatch = pathname.match(/^\/api\/trn\/(origin|xbl|psn)\/(.+)$/);
  if (trnMatch) {
    return proxyTRN(req, res, trnMatch[1], decodeURIComponent(trnMatch[2]));
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`\n  🎯 Apex Tracker → http://localhost:${PORT}`);
  console.log(`  缓存: ${CACHE_TTL/1000}s | 限流: ${RATE_LIMIT}次/分/IP | Key: ${API_KEY?'✅':'❌'}\n`);
});
