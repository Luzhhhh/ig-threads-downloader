// YouTube Innertube 多客户端兜底：数据中心 IP 常被要求登录，逐个客户端试
const CLIENTS = [
  { clientName:"IOS", clientVersion:"20.11.6", deviceMake:"Apple", deviceModel:"iPhone16,2", osName:"iOS", osVersion:"18.3.2.22D82" },
  { clientName:"ANDROID", clientVersion:"20.11.38", androidSdkVersion:30, osName:"Android", osVersion:"11" },
  { clientName:"ANDROID_VR", clientVersion:"1.65.10", deviceMake:"Oculus", deviceModel:"Quest 3", osName:"Android", osVersion:"12L", androidSdkVersion:32 },
  { clientName:"TVHTML5", clientVersion:"7.20250310.19.00" },
  { clientName:"WEB_EMBEDDED_PLAYER", clientVersion:"2.20250310.00.00" },
  { clientName:"MWEB", clientVersion:"2.20250310.00.00" },
];
async function visitorData() {
  try {
    const r = await fetch("https://www.youtube.com/", { headers:{ "User-Agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" } });
    const t = await r.text();
    return (t.match(/"visitorData":"([^"]+)"/) || [])[1] || null;
  } catch { return null; }
}
async function innertube(videoId) {
  const vd = await visitorData();
  let last = null;
  for (const c of CLIENTS) {
    try {
      const client = { ...c, hl:"zh", gl:"HK" };
      if (vd) client.visitorData = vd;
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method:"POST",
        headers:{ "Content-Type":"application/json", ...(vd ? { "X-Goog-Visitor-Id": vd } : {}) },
        body: JSON.stringify({ videoId, context:{ client },
          playbackContext:{ contentPlaybackContext:{ html5Preference:"HTML5_PREF_WANTS" } } }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      last = data;
      const st = data.playabilityStatus && data.playabilityStatus.status;
      const sd = data.streamingData || {};
      if (st === "OK" && ((sd.adaptiveFormats||[]).some(f=>f.url) || (sd.formats||[]).some(f=>f.url))) return data;
    } catch {}
  }
  return last;
}
module.exports = { innertube };
