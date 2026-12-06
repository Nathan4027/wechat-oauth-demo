# 微信登入 Demo (WeChat OAuth2 website login)

零依賴 Node 伺服器，跑完整 `snsapi_login` OAuth2 流程。兩種模式：

- **MOCK**（預設，不用憑證）：本機模擬掃碼回調，把整條流程跑通。
- **REAL**：填 `WECHAT_APPID` + `WECHAT_SECRET` 就打真微信 API。

## 跑起來

```powershell
cd "C:\Users\mcnntsao\Desktop\QR55\wechat-oauth-demo"
node server.js
```

開 `http://localhost:3000` → 按「使用微信登入」。
MOCK 模式會到模擬掃碼頁，按確認即登入成功，顯示使用者資料。

## 改真實模式

編輯 `.env` 填入憑證（server 啟動會自動讀 `.env`，不覆蓋已存在的環境變數）：

```
WECHAT_APPID=你的appid
WECHAT_SECRET=你的secret
BASE_URL=http://你的網域
PORT=3000
```

然後 `node server.js`，`/config` 會顯示 `real:true`，`/login` 轉到微信掃碼頁。
或用環境變數臨時覆蓋：

```powershell
$env:WECHAT_APPID="你的appid"; $env:WECHAT_SECRET="你的secret"; node server.js
```

`.env` 已列入 `.gitignore`，別提交憑證。

## 流程 (REAL)

1. `/login` → 轉址到 `open.weixin.qq.com/connect/qrconnect`（掃碼頁）。
2. 使用者掃碼授權 → 微信轉回 `/callback?code=&state=`。
3. 後端用 code 換 `access_token`+`openid`（`sns/oauth2/access_token`）。
4. 再拿 `sns/userinfo` 取暱稱、頭像。
5. 轉回首頁顯示。

## Session / 登出

- 登入成功後，後端建 session（伺服器端 `Map`），下發 `sid` cookie：`HttpOnly`、`SameSite=Lax`、`Max-Age=7天`、`https` 時加 `Secure`。
- `GET /me` → `{user}` 讀目前登入者；前端靠它判斷登入狀態，不再用 URL 傳資料。
- `GET /logout` → 刪 session + 清 cookie（帶 `Accept: application/json` 回 `{ok:true}`，否則轉回首頁）。
- 重整頁面仍保持登入（cookie）；按登出即清除。

正式環境把 session store 換成 Redis/DB，別用記憶體 `Map`（重啟即失、不跨機）。

## 上線前

- 到 open.weixin.qq.com 註冊「網站應用」，拿 AppID/AppSecret（需審核、300 RMB）。
- 後台「授權回調域」填你的網域（只填網域，不含 http/path），要和 `BASE_URL` 一致。
- `state` 已做一次性 + 10 分鐘 TTL 防 CSRF；`AppSecret` 只放後端，別進前端。
