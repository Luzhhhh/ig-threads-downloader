// 解析 IG / Threads / X / 抖音 / 小红书公开帖子链接，返回媒体直链 JSON。
// 原理：抓取平台公开页面（embed / 分享页）HTML 中的结构化数据提取 CDN 媒体 URL。
// 抖音视频用 play 接口（非 playwm）即无水印，并请求 1080p 最高档。
// 不需要任何账号或密钥。仅支持公开帖子。
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function extractUrl(text) {
  if (!text) return null;
  const m = String(text).match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/i);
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
  if (host === "douyin.com" || host.endsWith(".douyin.com") || host === "iesdouyin.com") {
    let m = path.match(/^\/(?:video|note)\/(\d+)/) || path.match(/^\/share\/(?:video|note)\/(\d+)/);
    if (m) return { platform: "douyin", code: m[1] };
    return { platform: "douyin", short: true, url };
  }
  if (host === "xhslink.com" || host.endsWith(".xhslink.com")) {
    return { platform: "xiaohongshu", short: true, url };
  }
  if (host === "xiaohongshu.com" || host.endsWith(".xiaohongshu.com") || host === "rednote.com" || host.endsWith(".rednote.com")) {
    const m = path.match(/^\/(?:explore|discovery\/item)\/([0-9a-fA-F]{24})/);
    if (m) return { platform: "xiaohongshu", code: m[1], url };
    return { platform: "xiaohongshu", short: true, url };
  }
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    const m = path.match(/^\/([^/]+)\/status\/(\d+)/) || path.match(/^\/i\/web\/status\/(\d+)/);
    if (m) return { platform: "x", handle: m.length>2?decodeURIComponent(m[1]):null, code: m[m.length-1] };
    return null;
  }
  if (host === "t.co") return { platform: "x", short: true, url };
  if (host === "weibo.com" || host === "m.weibo.cn" || host === "weibo.cn" || host.endsWith(".weibo.com")) {
    // detail 必须排在 uid/bid 之前，否则 /2/detail/<id> 会把 "detail" 误认成帖子 id
    let m = path.match(/^\/(?:\d+\/)?detail\/(\w+)/) || path.match(/^\/status\/(\w+)/) || path.match(/^\/\d+\/([A-Za-z0-9]+)/);
    if (m) return { platform: "weibo", code: m[1], url };
    return { platform: "weibo", short: true, url };
  }
  if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be" || host === "youtube-nocookie.com") {
    let m = path.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{6,20})/);
    if (!m && host === "youtu.be") m = path.match(/^\/([A-Za-z0-9_-]{6,20})/);
    if (!m) { const v = u.searchParams.get("v"); if (v) m = [null, v]; }
    if (m) return { platform: "youtube", code: m[1] };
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

// 短链接（Threads share / 抖音 v.douyin.com / 小红书 xhslink）：逐跳跟随重定向找真实帖子
async function resolveShort(url) {
  let current = url;
  for (let i = 0; i < 10; i++) {
    const parsed = parseInput(current);
    if (parsed && parsed.code) return { ...parsed, url: current };
    const res = await fetchText(current, { redirect: "manual" });
    const loc = res.headers.get("location");
    if (!loc) break;
    current = new URL(loc, current).toString();
  }
  const parsed = parseInput(current);
  return parsed && parsed.code ? { ...parsed, url: current } : null;
}
const resolveThreadsShort = resolveShort;

function unescapeHtml(s) {
  // embed 页的 JSON 是双重转义的（\\\"），要解两遍才得到正常引号
  let out = s;
  for (let i = 0; i < 4 && /\\["/]/.test(out); i++) {
    out = out
      .replace(/\\u0026/g, "&")
      .replace(/\\u00253D/g, "%3D")
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .replace(/\\"/g, '"');
  }
  return out;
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

  // IG 轮播（GraphSidecar）：按 edge_sidecar_to_children 的顺序逐个取，
  // 视频页取 video_url（不是封面 display_url），图片页取 display_url。
  // 不能走下面的通用正则：它会把视频封面当图片、漏掉视频，还会混入推荐帖。
  const sidecarAt = text.indexOf('"edge_sidecar_to_children"');
  if (sidecarAt >= 0) {
    const rest = text.slice(sidecarAt);
    for (const chunk of rest.split('{"node":{').slice(1)) {
      const isVideo = /"is_video"\s*:\s*true/.test(chunk.slice(0, 400));
      const dim = chunk.match(/"dimensions"\s*:\s*\{"height"\s*:\s*(\d+)\s*,\s*"width"\s*:\s*(\d+)\}/);
      if (isVideo) {
        const v = chunk.match(/"video_url"\s*:\s*"([^"]+)"/);
        if (v) add("video", v[1], dim && +dim[2], dim && +dim[1]);
      } else {
        const d = chunk.match(/"display_url"\s*:\s*"([^"]+)"/);
        if (d) add("image", d[1], dim && +dim[2], dim && +dim[1]);
      }
      // 节点区结束（后面是 caption/likes 等），避免扫到推荐帖
      if (chunk.includes('"edge_media_to_caption"')) break;
    }
    if (items.length) return items;
  }
  // 单视频帖：video_url 优先于封面
  for (const m of text.matchAll(/"video_url"\s*:\s*"([^"]+)"/g)) add("video", m[1]);
  if (items.length) return items;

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


// ---------- 抖音 ----------
function findDeep(obj, pred, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 12) return null;
  if (pred(obj)) return obj;
  for (const v of Object.values(obj)) {
    const r = findDeep(v, pred, depth + 1);
    if (r) return r;
  }
  return null;
}

function parseRouterData(html) {
  const m = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

async function resolveDouyin(parsed) {
  let lastErr = null;
  for (const kind of ["video", "note"]) {
    try {
      const res = await fetchText(`https://www.iesdouyin.com/share/${kind}/${parsed.code}/`);
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const data = parseRouterData(await res.text());
      const item = data && findDeep(data, o => o && (o.aweme_id || o.desc !== undefined) && (o.video || o.images));
      if (!item) { lastErr = "分享页里没找到作品数据"; continue; }
      const media = [];
      if (Array.isArray(item.images) && item.images.length) {
        for (const img of item.images) {
          const urls = (img.url_list || []).filter(Boolean);
          if (!urls.length) continue;
          // 优先原图域名/大图：取 url_list 里分辨率参数最大的
          const best = urls.slice().sort((a, b) => b.length - a.length)[0];
          media.push({ type: "image", url: best, width: img.width || null, height: img.height || null });
        }
      }
      // 图文帖的 item.video 是图片轮播合成的视频，不要混进去，只给图片
      const v = media.length ? null : item.video;
      if (v && (v.play_addr || v.bit_rate)) {
        let url = null, width = v.width || null, height = v.height || null;
        if (Array.isArray(v.bit_rate) && v.bit_rate.length) {
          const top = v.bit_rate.slice().sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0))[0];
          url = top.play_addr && top.play_addr.url_list && top.play_addr.url_list[0];
          width = (top.play_addr && top.play_addr.width) || width;
          height = (top.play_addr && top.play_addr.height) || height;
        }
        if (!url && v.play_addr && v.play_addr.uri) {
          // play（非 playwm）= 无水印；ratio=1080p 请求最高档，源视频更低时自动降档
          url = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(v.play_addr.uri)}&ratio=1080p&line=0`;
        } else if (url) {
          url = url.replace("/playwm/", "/play/");
        }
        if (url) media.unshift({ type: "video", url, width, height });
      }
      if (media.length) {
        return {
          author: (item.author && item.author.nickname) || null,
          caption: item.desc || null,
          media,
        };
      }
      lastErr = "没提取到媒体";
    } catch (e) { lastErr = e.message; }
  }
  throw new Error(lastErr || "抖音解析失败");
}

// ---------- 小红书 ----------
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function parseInitialState(html) {
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1].replace(/:undefined/g, ":null")); } catch { return null; }
}

// 小红书图片升清：去掉 !nd_xxx 缩放后缀和 imageView2 参数，拿原图；http 升 https（代理只收 https）。
// 注意 !rnxxx 后缀不能去，rednotecdn 去掉会 403（2026-12-31 实测）。
function xhsHdImage(url) {
  if (!url) return url;
  let u = url.startsWith("//") ? "https:" + url : url.replace(/^http:\/\//, "https://");
  u = u.replace(/!nd_[^/?]+/, "").replace(/([?&])imageView2[^&]*/g, "$1").replace(/[?&]$/, "");
  return u;
}

async function resolveXiaohongshu(parsed) {
  const token = (() => { try { return new URL(parsed.url || "").search; } catch { return ""; } })();
  const urls = [...new Set([
    parsed.url,
    `https://www.xiaohongshu.com/explore/${parsed.code}${token}`,
    `https://www.xiaohongshu.com/discovery/item/${parsed.code}${token}`,
  ].filter(Boolean))];
  let lastErr = null;
  // 桌面 UA 会被跳到 rednote 登录页（无笔记数据），手机 UA 才能拿到分享页；桌面留作兜底
  for (const url of urls) {
   for (const ua of [UA, DESKTOP_UA]) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": ua, "Accept-Language": "zh-CN,zh;q=0.9" },
      });
      if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
      const html = await res.text();
      if (/error_code=30|安全限制|访问链接异常|当前笔记暂时无法浏览/.test(html) && !html.includes("imageList")) {
        lastErr = "小红书拦截了无令牌访问";
        continue;
      }
      const state = parseInitialState(html);
      const note = state && findDeep(state, o => o && Array.isArray(o.imageList) && (o.title !== undefined || o.desc !== undefined));
      const media = [];
      if (note) {
        for (const img of note.imageList || []) {
          let best = null;
          if (Array.isArray(img.infoList) && img.infoList.length) {
            const dft = img.infoList.find(i => i.imageScene === "WB_DFT") || img.infoList.find(i => i.imageScene === "H5_DTL") || img.infoList.find(i => !/PRV/.test(i.imageScene || "")) || img.infoList[img.infoList.length - 1];
            best = dft && dft.url;
          }
          best = best || img.urlDefault || img.urlPre || img.url;
          if (best) media.push({ type: "image", url: xhsHdImage(best), width: img.width || null, height: img.height || null });
        }
        const stream = note.video && note.video.media && note.video.media.stream;
        if (stream) {
          const all = [...(stream.h264 || []), ...(stream.h265 || []), ...(stream.av1 || [])];
          if (all.length) {
            const top = all.slice().sort((a, b) =>
              ((b.avgBitrate || b.videoBitrate || 0) - (a.avgBitrate || a.videoBitrate || 0)))[0];
            const vurl = top.masterUrl || (top.backupUrls && top.backupUrls[0]);
            if (vurl) media.unshift({ type: "video", url: vurl, width: top.width || null, height: top.height || null });
          }
        }
        if (media.length) {
          return {
            author: (note.user && (note.user.nickname || note.user.nickName)) || null,
            caption: [note.title, note.desc].filter(Boolean).join(" ") || null,
            media,
          };
        }
      }
      // og 兜底（排除平台默认图）
      const og = unescapeHtml(html).match(/property="og:image"\s+content="([^"]+)"/);
      if (og && !/fe-platform|rednotecdn\.com\/fe/.test(og[1])) {
        return { author: null, caption: null, media: [{ type: "image", url: xhsHdImage(og[1]), width: null, height: null }] };
      }
      lastErr = "页面里没找到笔记数据";
    } catch (e) { lastErr = e.message; }
   }
  }
  throw new Error(
    (lastErr || "小红书解析失败") +
    "。小红书需要带令牌的分享链接：在小红书 App 里点分享→复制链接，把整段文字粘贴过来再试。"
  );
}

// ---------- X (Twitter) ----------
async function resolveX(parsed) {
  // fxtwitter 公开接口，返回推文媒体直链；视频取最高码率，图片升原图
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${parsed.code}`, { headers: { "User-Agent": UA } });
    if (res.ok) {
      const data = await res.json();
      const tweet = data && data.tweet;
      const media = [];
      const m = tweet && tweet.media;
      if (m) {
        for (const p of m.photos || []) {
          let url = p.url || "";
          if (url.includes("pbs.twimg.com")) url = url.split("?")[0] + "?format=jpg&name=orig";
          if (url) media.push({ type: "image", url, width: p.width || null, height: p.height || null });
        }
        for (const v of m.videos || []) {
          let url = v.url, width = v.width || null, height = v.height || null;
          if (Array.isArray(v.variants) && v.variants.length) {
            const mp4 = v.variants.filter(x => x.content_type === "video/mp4" || /\.mp4/.test(x.url || ""));
            const top = (mp4.length ? mp4 : v.variants).slice().sort((a,b)=>(b.bitrate||0)-(a.bitrate||0))[0];
            if (top && top.url) url = top.url;
          }
          if (url) media.push({ type: "video", url, width, height, thumbnail: v.thumbnail_url || null });
        }
      }
      if (media.length) return { author: tweet.author && (tweet.author.name || tweet.author.screen_name), caption: tweet.text || null, media };
      if (tweet) throw new Error("这条推文没有图片或视频");
    }
  } catch (e) { if (/没有图片/.test(e.message)) throw e; }
  // vxtwitter 兜底
  const res2 = await fetch(`https://api.vxtwitter.com/Twitter/status/${parsed.code}`, { headers: { "User-Agent": UA } });
  if (!res2.ok) throw new Error(`X 解析失败 HTTP ${res2.status}`);
  const d2 = await res2.json();
  const media = [];
  for (const item of d2.media_extended || []) {
    if (item.type === "image") {
      let url = item.url || "";
      if (url.includes("pbs.twimg.com")) url = url.split("?")[0] + "?format=jpg&name=orig";
      if (url) media.push({ type: "image", url, width: item.size && item.size.width, height: item.size && item.size.height });
    } else if (item.url) media.push({ type: "video", url: item.url, width: item.size && item.size.width, height: item.size && item.size.height, thumbnail: item.thumbnail_url || null });
  }
  if (!media.length) throw new Error("这条推文没有图片或视频，或账号是私密的");
  return { author: d2.user_name || null, caption: d2.text || null, media };
}

// ---------- 微博 ----------
function weiboOrig(url) {
  if (!url) return url;
  let u = url.startsWith("//") ? "https:" + url : url;
  // sinaimg 路径段决定尺寸：thumbnail/bmiddle/mw690/large -> orignal（微博拼写）原图
  u = u.replace(/\/(thumbnail|bmiddle|mw690|mw1024|large|orj360|orj480|orj720|orj1080)\//, "/orignal/");
  return u;
}
async function weiboVisitorCookie() {
  // 微博对无 cookie 的服务器请求一律跳访客验证。走官方访客流程拿 SUB/SUBP，
  // 不需要任何账号。失败返回 null，调用方继续走无 cookie 兜底。
  const deskUA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  try {
    const fp = JSON.stringify({
      os: "1",
      browser: "Chrome124,0,0,0",
      fonts: "undefined",
      screenInfo: "1920*1080*24",
      plugins:
        "Portable Document Format::internal-pdf-viewer::Chrome PDF Plugin|::mhjfbmdgcfjbbpaeojofohoefgiehjai::Chrome PDF Viewer",
    });
    const r1 = await fetch("https://passport.weibo.com/visitor/genvisitor", {
      method: "POST",
      headers: {
        "User-Agent": deskUA,
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: "https://passport.weibo.com/visitor/visitor?entry=miniblog&a=enter&url=https%3A%2F%2Fweibo.com%2F&domain=weibo.com&ua=php-sso_sdk_client-0.6.36&_rand=0.1",
      },
      body: new URLSearchParams({ cb: "gen_callback", fp }),
    });
    const t1 = await r1.text();
    const tid = (t1.match(/"tid":"([^"]+)"/) || [])[1];
    if (!tid) return null;
    const url =
      "https://passport.weibo.com/visitor/visitor?a=incarnate&t=" +
      encodeURIComponent(tid) +
      "&w=2&c=095&gc=&cb=cross_domain&from=weibo&_rand=" +
      Math.random();
    const r2 = await fetch(url, {
      headers: { "User-Agent": deskUA, Referer: "https://passport.weibo.com/" },
    });
    const t2 = await r2.text();
    const sub = (t2.match(/"sub":"([^"]+)"/) || [])[1];
    const subp = (t2.match(/"subp":"([^"]+)"/) || [])[1];
    if (!sub) return null;
    return "SUB=" + sub + (subp ? "; SUBP=" + subp : "");
  } catch {
    return null;
  }
}

function weiboStatusToMedia(status) {
  const media = [];
  if (!status) return media;
  // weibo.com/ajax 结构：pic_ids + pic_infos[pid].{large,original}
  if (status.pic_infos && Array.isArray(status.pic_ids)) {
    for (const pid of status.pic_ids) {
      const info = status.pic_infos[pid] || {};
      const raw =
        (info.original && info.original.url) ||
        (info.large && info.large.url) ||
        `https://wx1.sinaimg.cn/large/${pid}.jpg`;
      media.push({
        type: "image",
        url: weiboOrig(raw),
        width: (info.large && info.large.width) || null,
        height: (info.large && info.large.height) || null,
      });
    }
  }
  // m.weibo.cn 结构：pics[]
  if (!media.length) {
    for (const pic of status.pics || []) {
      const raw =
        (pic.large && pic.large.url) ||
        pic.url ||
        (pic.pid && `https://wx1.sinaimg.cn/large/${pic.pid}.jpg`);
      if (raw)
        media.push({
          type: "image",
          url: weiboOrig(raw),
          width: (pic.large && pic.large.geo && pic.large.geo.width) || null,
          height: (pic.large && pic.large.geo && pic.large.geo.height) || null,
        });
    }
  }
  if (!media.length && Array.isArray(status.pic_ids)) {
    for (const pid of status.pic_ids)
      media.push({ type: "image", url: `https://wx1.sinaimg.cn/orignal/${pid}.jpg`, width: null, height: null });
  }
  const pi = status.page_info;
  if (pi && pi.media_info) {
    const v =
      pi.media_info.stream_url_hd ||
      pi.media_info.mp4_hd_url ||
      pi.media_info.stream_url ||
      pi.media_info.mp4_sd_url;
    if (v)
      media.unshift({
        type: "video",
        url: String(v).replace(/^http:/, "https:"),
        width: null,
        height: null,
        thumbnail: pi.page_pic && pi.page_pic.url,
      });
  }
  return media;
}

async function resolveWeibo(parsed) {
  const cookie = await weiboVisitorCookie();
  const deskUA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  const attempts = [
    {
      url: `https://weibo.com/ajax/statuses/show?id=${parsed.code}`,
      headers: {
        "User-Agent": deskUA,
        "Accept-Language": "zh-CN,zh;q=0.9",
        Referer: `https://weibo.com/detail/${parsed.code}`,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    },
    {
      url: `https://m.weibo.cn/statuses/show?id=${parsed.code}`,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "zh-CN,zh;q=0.9",
        Referer: "https://m.weibo.cn/",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    },
    {
      url: `https://m.weibo.cn/status/${parsed.code}`,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "zh-CN,zh;q=0.9",
        Referer: "https://m.weibo.cn/",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    },
  ];
  let lastErr = null;
  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.url, { headers: attempt.headers });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {}
      const status = data && (data.data || data);
      const media = weiboStatusToMedia(status);
      if (media.length) {
        return {
          author: status.user && status.user.screen_name,
          caption:
            String(status.text_raw || status.text || "")
              .replace(/<[^>]+>/g, "")
              .slice(0, 300) || null,
          media,
        };
      }
      // HTML 兜底：提取 sinaimg 图片并升原图，去重
      const seen = new Set();
      for (const m of unescapeHtml(text).matchAll(
        /https?:\/\/wx\d\.sinaimg\.cn\/[a-z0-9]+\/[A-Za-z0-9]+\.(?:jpg|jpeg|png|gif|webp)/gi
      )) {
        const orig = weiboOrig(m[0]);
        const key = orig.split("/").pop();
        if (!seen.has(key)) {
          seen.add(key);
          media.push({ type: "image", url: orig, width: null, height: null });
        }
      }
      if (media.length) return { author: null, caption: null, media };
      lastErr = /Sina Visitor|passport/.test(text)
        ? "微博拦截了服务器访问（访客验证）"
        : "页面里没找到微博数据";
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(lastErr || "微博解析失败");
}
async function resolveYoutube(parsed) {
  const { innertube } = require("./ytclients.js");
  const data = await innertube(parsed.code);
  if (!data) throw new Error("YouTube 接口没响应，稍后再试。");
  const status = data.playabilityStatus && data.playabilityStatus.status;
  if (status && status !== "OK") throw new Error("这个视频下不了（" + status + "），可能是私密/年龄限制/地区限制。");
  const vd = data.videoDetails || {};
  const ad = ((data.streamingData || {}).adaptiveFormats || []).filter(f => f.url && /^video\/mp4/.test(f.mimeType || ""));
  const top = ad.filter(f => Math.min(f.width||9999,f.height||9999) <= 1080).sort((a,b)=>Math.min(b.width||0,b.height||0)-Math.min(a.width||0,a.height||0))[0];
  return {
    author: vd.author || null,
    caption: vd.title || null,
    media: [{ type: "video", url: "/api/yt?id=" + parsed.code,
      width: top ? top.width : null, height: top ? top.height : null,
      thumbnail: "https://i.ytimg.com/vi/" + parsed.code + "/hqdefault.jpg" }],
  };
}

async function resolvePost(parsed) {
  if (parsed.platform === "youtube") return resolveYoutube(parsed);
  if (parsed.platform === "douyin") return resolveDouyin(parsed);
  if (parsed.platform === "xiaohongshu") return resolveXiaohongshu(parsed);
  if (parsed.platform === "x") return resolveX(parsed);
  if (parsed.platform === "weibo") return resolveWeibo(parsed);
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
      error: "没认出这是链接。支持 IG、Threads、X、微博、抖音、小红书、YouTube 的帖子/分享链接，分享文字整段粘贴也可以。",
    });
  }
  try {
    if (parsed.short) {
      const real = await resolveShort(parsed.url);
      if (!real) return res.status(404).json({ ok: false, error: "这个分享链接打不开，帖子可能已删除或设为私密。" });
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
      error: (parsed.platform === "xiaohongshu" || parsed.platform === "weibo" || parsed.platform === "youtube") ? e.message : "解析失败：帖子可能是私密/已删除，或平台临时限流。确认是公开帖子后稍等一会儿再试。",
      detail: e.message,
    });
  }
}

module.exports = handler;
module.exports.parseInput = parseInput;
module.exports.extractUrl = extractUrl;
module.exports.extractMedia = extractMedia;
module.exports.xhsHdImage = xhsHdImage;
