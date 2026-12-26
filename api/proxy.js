// 代理下载媒体：解决跨域，并给出正确的文件名和类型，
// 这样 iPhone 上存下来是正规 .jpg / .mp4，能进相册。
const ALLOWED_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com|threads\.com|threads\.net|douyin\.com|iesdouyin\.com|snssdk\.com|zjcdn\.com|douyinvod\.com|byteimg\.com|douyinpic\.com|douyinstatic\.com|amemv\.com|xhscdn\.com|rednotecdn\.com|xiaohongshu\.com|rednote\.com|twimg\.com|sinaimg\.cn|weibocdn\.com|weibo\.com|weibo\.cn)$/i;

function safeName(name, fallback) {
  const clean = String(name || "").replace(/[^\w\u4e00-\u9fa5.-]+/g, "_").slice(0, 80);
  return clean || fallback;
}

async function handler(req, res) {
  const url = req.query && req.query.url;
  if (!url) return res.status(400).json({ ok: false, error: "缺少 url 参数。" });
  let target;
  try { target = new URL(url); } catch { return res.status(400).json({ ok: false, error: "链接格式不对。" }); }
  if (target.protocol !== "https:" || !ALLOWED_HOST.test(target.hostname)) {
    return res.status(403).json({ ok: false, error: "只允许下载 IG/Threads/X/微博/抖音/小红书的媒体文件。" });
  }
  try {
    const upstream = await fetch(target.toString(), {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        Referer: /douyin|snssdk|zjcdn|byteimg|amemv/.test(target.hostname)
          ? "https://www.douyin.com/"
          : /xhscdn|rednote|xiaohongshu/.test(target.hostname)
            ? "https://www.xiaohongshu.com/"
            : /twimg/.test(target.hostname)
              ? "https://x.com/"
              : /sinaimg|weibo/.test(target.hostname)
                ? "https://weibo.com/"
            : "https://www.instagram.com/",
      },
    });
    if (!upstream.ok) return res.status(502).json({ ok: false, error: `下载失败（HTTP ${upstream.status}），链接可能已过期，重新解析一次。` });

    const isVideo = /\.mp4(\?|$)/i.test(target.pathname) || /\/aweme\/v1\/play/.test(target.pathname) || (upstream.headers.get("content-type") || "").includes("video");
    const ext = isVideo ? "mp4" : (/\.png(\?|$)/i.test(target.pathname) ? "png" : /\.gif(\?|$)/i.test(target.pathname) ? "gif" : "jpg");
    const filename = safeName(req.query.name, `media.${ext}`);
    const finalName = filename.toLowerCase().endsWith("." + ext) ? filename : `${filename}.${ext}`;
    res.setHeader("Content-Type", isVideo ? "video/mp4" : ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/jpeg");
    const len = upstream.headers.get("content-length");
    if (len) res.setHeader("Content-Length", len);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(finalName)}"`);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.status(200);
    // 流式转发：大视频不整段缓冲，避免函数超时/内存爆
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) await new Promise(r => res.once("drain", r));
    }
    return res.end();
  } catch (e) {
    return res.status(502).json({ ok: false, error: "下载失败，请稍后再试。", detail: e.message });
  }
}

module.exports = handler;
module.exports.safeName = safeName;
