# 部署上線（雲端 Node 主機）

這是動態 Node 伺服器，不能用靜態託管。以下用 **Render** 免費方案（Railway/Fly 類似）。

## 前置：微信「網站應用」

真登入必備，只有你帳號能做：

1. open.weixin.qq.com → 管理中心 → 網站應用 → 建立（需審核、300 RMB）。
2. 拿到 **AppID**、**AppSecret**。
3. 「授權回調域」填你的**部署網域**（只填網域，例 `wechat-oauth-demo.onrender.com`，不含 `https://`、不含路徑）。
   - 微信 `redirect_uri` 的網域必須和這裡一致，否則報 `redirect_uri 參數錯誤`。
   - 注意：微信對網站應用常要求網域已 **ICP 備案**（中國大陸）。

## 步驟（Render）

1. 把 `wechat-oauth-demo` 推上 GitHub：
   ```powershell
   cd "C:\Users\mcnntsao\Desktop\QR55\wechat-oauth-demo"
   git init; git add .; git commit -m "wechat oauth demo"
   git branch -M main
   git remote add origin https://github.com/你的帳號/wechat-oauth-demo.git
   git push -u origin main
   ```
   （`.env` 已被 `.gitignore` 擋住，不會上傳。）

2. Render → New → Blueprint → 選這個 repo（會讀 `render.yaml`）。

3. 部署後，在 Render 服務的 **Environment** 填：
   - `WECHAT_APPID` = 你的 appid
   - `WECHAT_SECRET` = 你的 secret
   - `BASE_URL` = `https://你的服務網址`（Render 給的，例 `https://wechat-oauth-demo.onrender.com`）
   - `PORT` 不用填，Render 自動給。

4. 回微信後台，把「授權回調域」設成同一個網域（不含 https）。

5. 開 `https://你的服務網址` → 按登入 → 真微信掃碼。

## 檢查

- `GET /config` 應回 `{"real":true,...}`。
- cookie 在 https 下自動帶 `Secure`（server.js 看 `BASE_URL` 是否 https）。

## 正式環境注意

- session 現在存記憶體 `Map`：重啟即失、不跨多實例。Render free 會休眠重啟 → 登入狀態會掉。正式請換 Redis/DB session store。
- `AppSecret` 只放主機環境變數，別進前端、別進 git。
