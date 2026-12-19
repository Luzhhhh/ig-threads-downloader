# IG / Threads / 抖音 / 小红书 无水印下载（Vercel 免费部署版）

粘贴 IG、Threads、抖音、小红书的帖子/分享链接（含各平台短链接、分享文字整段粘贴），解析出无水印高清原图/视频，多图全部抓齐；抖音视频请求 1080p 无水印档，小红书图片去掉缩放参数拿原图、视频取最高码率；iPhone 上点「存到相册」弹系统菜单选「存储图像/存储视频」直接进相册。仅支持公开帖子，不需要任何账号或密钥。

## 文件结构

- `public/index.html` — 单页前端（移动优先、中文界面、过往记录折叠区，记录存在浏览器 localStorage）
- `api/resolve.js` — 解析接口（Vercel Serverless Function）：识别四平台链接，短链接跟随重定向；IG/Threads 抓公开 embed 页，抖音抓 iesdouyin 分享页 `_ROUTER_DATA` 并构造 play 无水印 1080p 直链，小红书抓笔记页 `__INITIAL_STATE__`（需带 xsec_token 的分享链接）
- `api/proxy.js` — 下载代理：带正确文件名（.jpg/.mp4）和类型，避免存成无名 data 文件
- `vercel.json` — 函数超时设置

## 部署步骤（手机也能操作）

### 1. 注册 Vercel（免费）
打开 https://vercel.com ，点 Sign Up，用邮箱或 GitHub 账号注册，选 Hobby（免费）计划。

### 2. 上传这个项目
方法 A（推荐，有 GitHub 账号）：把解压后的文件夹传到一个 GitHub 仓库，在 Vercel 点 Add New → Project → Import 这个仓库，Framework Preset 选 Other，直接 Deploy。
方法 B（没电脑时）：在 Vercel 网页版 Add New → Project 里选择从 Git 导入；纯手机上传文件夹比较麻烦，建议借电脑一次，或先把代码传到 GitHub（GitHub 手机网页可新建仓库并上传文件）。

部署成功后会得到一个 `xxx.vercel.app` 地址，打开就能用。

### 3. 绑定自己的域名
1. 在 Vercel 项目里打开 Settings → Domains，输入你的域名（如 `down.example.com` 或根域名 `example.com`），点 Add。
2. Vercel 会提示要加的 DNS 记录，照抄即可，常见是：
   - 子域名（如 down）：在域名服务商处添加 CNAME 记录，主机记录填 `down`，记录值填 `cname.vercel-dns.com`
   - 根域名：添加 A 记录，主机记录填 `@`，记录值填 Vercel 页面显示的 IP（以页面提示为准，不要凭记忆填）
3. 回到你买域名的网站（阿里云/腾讯云/Cloudflare/Namecheap 等），找到「域名解析/DNS」页面，添加上面那条记录，保存。
4. 等几分钟到几小时，Vercel 的 Domains 页面显示 Valid Configuration 后，就能用自己的域名打开，HTTPS 证书会自动签发。

## 已知限制

- 仅公开帖子；私密、已删除、需登录查看的内容解析不了。
- 各平台可能对服务器 IP 限流，偶尔解析失败，稍等再试；平台改版时页面结构变化也可能导致失效，需要更新 `api/resolve.js` 的提取逻辑。
- 小红书必须用 App 里「分享→复制链接」的整段文字（带 xsec_token 令牌），裸的 explore 链接会被小红书拦截。
- 抖音源视频本身低于 1080p 时自动降到源最高档。
- Vercel 免费版有函数执行时长和带宽额度，个人使用足够；大视频代理下载受函数超时（已设 60 秒）和响应大小限制。
- 过往记录存在各自浏览器里，换设备不互通。
- 请只下载你有权保存的内容，尊重原作者版权。
