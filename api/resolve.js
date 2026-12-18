// 解析 IG / Threads 公开帖子链接，返回媒体直链 JSON。
// 原理：抓取平台公开的 embed 页面 HTML，从中提取 CDN 媒体 URL。
// 不需要任何账号或密钥。仅支持公开帖子。
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function extractUrl(text) {
  if (!text) return null;
  const m = String(text).match(/https?:\/\/[^\s"'<>，。、）)]+/i);
  return m ? m[0].replace(/[.,;]+$/, "") : null;
}

// 识别链接类型。返回 {platform, code, handle?} 或 {short:true,url} 或 null
function parseInput(text) {
  const url = extractUrl(text);
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const path = u.pathname;

  if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    const m = path.match(/^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    if (m) return { platform: "instagram", code: m[1] };
    return null;
  }
  if (host === "threads.com" || host === "threads.net") {
    let m = path.match(/^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)/);
    if (m) return { platform: "threads", handle: decodeURIComponent(m[1]), code: m[2] };
    m = path.match(/^\/(?:share|t)\/([A-Za-z0-9_-]+)/);
    if (m) return { platform: "threads", short: true, url };
    return null;
  }
  return null;
}

async function fetchText(url, opts = {}) {
  const res = await fetch(url, {
    redirect: opts.redirect || "follow",
    headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
  });
  return res;
}

// Threads share/t 短链接：逐跳跟随重定向，找出真实帖子链接
async function resolveThreadsShort(url) {
  let current = url;
  for (let i = 0; i < 8; i++) {
    const res = await fetchText(current, { redirect: "manual" });
    const loc = res.headers.get("location");
    const parsed = parseInput(current);
    if (parsed && parsed.handle) return parsed;
    if (!loc) break;
    current = new URL(loc, current).toString();
    const p2 = parseInput(current);
    if (p2 && p2.handle) return p2;
  }
  return null;
}

function unescapeHtml(s) {
  return s
    .replace(/\\u0026/g, "&")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .replace(/\\"/g, '"');
}

// 从 embed HTML 中提取媒体。策略：
// 1) 优先解析结构化字段 image_versions2 / video_versions / display_url
// 2) 兜底：正则提取所有 CDN 图片/视频 URL 并去重
function extractMedia(html) {
  const text = unescapeHtml(html);
  const items = [];
  const seen = new Set();

  function add(type, url, width, height) {
    if (!url || typeof url !== "string") return;
    url = url.trim();
    if (!/^https:\/\//.test(url)) return;
    if (/profile_pic|150x150|s150x150/.test(url)) return;
    // 用去掉查询参数的路径去重（同一张图不同尺寸只留先出现的，通常是最大的）
    const key = url.split("?")[0];
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ type, url, width: width || null, height: height || null });
  }

  // video_versions: [{url,width,height},...] 取每组第一个（最高清）
  for (const m of text.matchAll(/"video_versions"\s*:\s*\[([^\]]+)\]/g)) {
    const first = m[1].match(/"url"\s*:\s*"([^"]+)"/);
    const w = m[1].match(/"width"\s*:\s*(\d+)/);
    const h = m[1].match(/"height"\s*:\s*(\d+)/);
    if (first) add("video", first[1], w && +w[1], h && +h[1]);
  }
  // image_versions2 candidates：每组取第一个
  for (const m of text.matchAll(/"image_versions2"\s*:\s*\{"candidates"\s*:\s*\[([^\]]+)\]/g)) {
    const first = m[1].match(/"url"\s*:\s*"([^"]+)"/);
    const w = m[1].match(/"width"\s*:\s*(\d+)/);
    const h = m[1].match(/"height"\s*:\s*(\d+)/);
    if (first) add("image", first[1], w && +w[1], h && +h[1]);
  }
  // display_url
  for (const m of text.matchAll(/"display_url"\s*:\s*"([^"]+)"/g)) add("image", m[1]);
  // og:image / og:video
  for (const m of text.matchAll(/property="og:(image|video)"\s+content="([^"]+)"/g)) {
    add(m[1] === "video" ? "video" : "image", m[2]);
  }
  // 兜底：CDN 直链
  if (items.length === 0) {
    for (const m of text.matchAll(/https:\/\/[^\s"'<>]+?\.(?:mp4)(?:\?[^\s"'<>]*)?/gi)) add("video", m[0]);
    for (const m of text.matchAll(/https:\/\/(?:scontent|instagram)[^\s"'<>]+?\.(?:jpg|jpeg|webp)(?:\?[^\s"'<>]*)?/gi)) add("image", m[0]);
  }
  return items;
}

function extractMeta(html) {
  const text = unescapeHtml(html);
  const author =
    (text.match(/"username"\s*:\s*"([^"]+)"/) || [])[1] ||
    (text.match(/property="og:title"\s+content="([^"]+)"/) || [])[1] ||
    null;
  const caption =
    (text.match(/"caption"\s*:\s*\{"text"\s*:\s*"([^"]{0,300})/) || [])[1] ||
    (text.match(/property="og:description"\s+content="([^"]{0,300})/) || [])[1] ||
    null;
  return { author, caption };
}

async function resolvePost(parsed) {
  const urls =
    parsed.platform === "instagram"
      ? [
          `https://www.instagram.com/p/${parsed.code}/embed/captioned/`,
          `https://www.instagram.com/reel/${parsed.code}/embed/`,
          `https://www.instagram.com/p/${parsed.code}/embed/`,
        ]
      : [
          `https://www.threads.com/@${parsed.handle}/post/${parsed.code}/embed`,
          `https://www.threads.net/@${parsed.handle}/post/${parsed.code}/embed`,
        ];
  let lastErr = null;
  for (const url of urls) {
    try {
      const res = await fetchText(url);
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const html = await res.text();
      const media = extractMedia(html);
      if (media.length) return { ...extractMeta(html), media, sourceUrl: url };
      lastErr = "页面里没找到媒体";
    } catch (e) { lastErr = e.message; }
  }
  throw new Error(lastErr || "解析失败");
}

async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();

  let input = (req.query && req.query.url) || "";
  if (req.method === "POST") {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
    input = (body && (body.url || body.text)) || input;
  }
  if (!input) return res.status(400).json({ ok: false, error: "请先粘贴链接。" });

  let parsed = parseInput(input);
  if (!parsed) {
    return res.status(400).json({
      ok: false,
      error: "没认出这是链接。请粘贴 IG 帖子链接（instagram.com/p/…）或 Threads 帖子/分享链接（threads.com/@…/post/… 或 threads.com/share/…）。",
    });
  }
  try {
    if (parsed.short) {
      const real = await resolveThreadsShort(parsed.url);
      if (!real) return res.status(404).json({ ok: false, error: "这个 Threads 分享链接打不开，帖子可能已删除或设为私密。" });
      parsed = real;
    }
    const result = await resolvePost(parsed);
    return res.status(200).json({
      ok: true,
      platform: parsed.platform,
      code: parsed.code,
      handle: parsed.handle || result.author || null,
      author: result.author,
      caption: result.caption,
      media: result.media,
    });
  } catch (e) {
    return res.status(502).json({
      ok: false,
      error: "解析失败：帖子可能是私密/已删除，或平台临时限流。确认是公开帖子后稍等一会儿再试。",
      detail: e.message,
    });
  }
}

module.exports = handler;
module.exports.parseInput = parseInput;
module.exports.extractUrl = extractUrl;
module.exports.extractMedia = extractMedia;
