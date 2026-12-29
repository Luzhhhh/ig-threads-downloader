// YouTube 下载：Innertube IOS 客户端拿音视频分离流，ffmpeg 合并成 mp4 流式返回。
const { spawn } = require("child_process");
let ffmpegPath = null;
try { ffmpegPath = require("ffmpeg-static"); } catch {}
const fs = require("fs"); const os = require("os"); const path = require("path");

async function innertube(videoId) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      videoId,
      context: { client: {
        clientName: "IOS", clientVersion: "20.11.6",
        deviceMake: "Apple", deviceModel: "iPhone16,2",
        osName: "iOS", osVersion: "18.3.2.22D82", hl: "zh", gl: "HK",
      } },
    }),
  });
  if (!res.ok) throw new Error("YouTube 接口 HTTP " + res.status);
  return res.json();
}

function pickFormats(data) {
  const sd = data.streamingData || {};
  const prog = (sd.formats || []).filter(f => f.url);
  if (prog.length) return { combined: prog.sort((a,b)=>(b.height||0)-(a.height||0))[0] };
  const ad = (sd.adaptiveFormats || []).filter(f => f.url);
  const videos = ad.filter(f => /^video\/mp4/.test(f.mimeType || "") && /avc1/.test(f.mimeType || ""));
  const audios = ad.filter(f => /^audio\/mp4/.test(f.mimeType || ""));
  if (!videos.length || !audios.length) return null;
  // 最高 1080p（按短边算，竖屏同理），避免文件过大和函数超时
  const shortSide = f => Math.min(f.width || 9999, f.height || 9999);
  const v = videos.filter(f => shortSide(f) <= 1080).sort((a,b)=>shortSide(b)-shortSide(a))[0] || videos[0];
  const a = audios.sort((a,b)=>(b.bitrate||0)-(a.bitrate||0))[0];
  return { video: v, audio: a };
}

async function handler(req, res) {
  const id = (req.query && req.query.id) || "";
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return res.status(400).json({ ok:false, error:"视频 id 不对。" });
  try {
    const data = await innertube(id);
    const status = data.playabilityStatus && data.playabilityStatus.status;
    if (status && status !== "OK") {
      return res.status(502).json({ ok:false, error:"这个视频下不了（" + status + "），可能是私密/年龄限制/地区限制。" });
    }
    const picked = pickFormats(data);
    if (!picked) return res.status(502).json({ ok:false, error:"没拿到可下载的视频流，稍后再试。" });
    const title = (data.videoDetails && data.videoDetails.title) || "youtube";
    const name = String(req.query.name || (title.replace(/[^\w\u4e00-\u9fa5.-]+/g,"_").slice(0,60) + ".mp4"));
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(name)}"`);
    if (picked.combined) {
      const up = await fetch(picked.combined.url);
      if (!up.ok) return res.status(502).json({ ok:false, error:"下载失败 HTTP " + up.status });
      const len = up.headers.get("content-length");
      if (len) res.setHeader("Content-Length", len);
      res.status(200);
      const reader = up.body.getReader();
      for (;;) { const {done,value} = await reader.read(); if (done) break;
        if (!res.write(Buffer.from(value))) await new Promise(r=>res.once("drain",r)); }
      return res.end();
    }
    if (!ffmpegPath) return res.status(500).json({ ok:false, error:"服务器缺少合并组件。" });
    // 先把音视频下到临时文件再合并（ffmpeg 直连 https 在部分环境不稳）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-"));
    const vPath = path.join(dir, "v.mp4"), aPath = path.join(dir, "a.m4a"), oPath = path.join(dir, "out.mp4");
    const download = async (url, dest) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error("媒体下载 HTTP " + r.status);
      fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
    };
    await Promise.all([download(picked.video.url, vPath), download(picked.audio.url, aPath)]);
    await new Promise((resolve, reject) => {
      const ff = spawn(ffmpegPath, ["-y","-loglevel","error","-i",vPath,"-i",aPath,
        "-map","0:v:0","-map","1:a:0","-c","copy",
        "-movflags","frag_keyframe+empty_moov+default_base_moof","-f","mp4",oPath]);
      let err = "";
      ff.stderr.on("data", d => err += d);
      ff.on("error", reject);
      ff.on("close", code => code === 0 ? resolve() : reject(new Error("合并失败 " + err.slice(0,200))));
    });
    const stat = fs.statSync(oPath);
    res.setHeader("Content-Length", stat.size);
    res.status(200);
    const stream = fs.createReadStream(oPath);
    stream.pipe(res);
    stream.on("close", () => { try { fs.rmSync(dir, { recursive:true, force:true }); } catch {} });
  } catch (e) {
    if (!res.headersSent) return res.status(502).json({ ok:false, error:"YouTube 下载失败，稍后再试。", detail:e.message });
    try { res.end(); } catch {}
  }
}
module.exports = handler;
module.exports.pickFormats = pickFormats;
