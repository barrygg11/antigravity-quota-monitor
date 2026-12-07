# 隱私說明

Antigravity Quota Monitor 在編輯器的擴充套件主機內運作。擴充套件未設定由維護者營運的後端，也沒有自動回報遙測或使用紀錄的功能。使用 Google 相關功能時，資料由編輯器、瀏覽器或 Antigravity CLI 與 Google 服務直接交換。

## Google 登入與連線

- **OAuth 憑證與 Token** — 匯入時從使用者選取的 Google Cloud JSON 讀取用戶端 ID 與密鑰，存入編輯器的 `SecretStorage`。登入透過系統瀏覽器，使用 PKCE 及 `127.0.0.1` 回呼。用戶端密鑰只在向 Google 的 Token 端點交換或更新 Token 時送出。擴充套件不會讀取 Gmail 郵件。
- **配額與帳號資料** — 以 Google Access Token 取得帳號電子郵件及名稱，並向 Google Cloud Code 傳送 Token 和請求所需的專案識別資訊，以取得方案、模型及配額。缺少配額專案時，擴充套件可能請 Google 初始化適用的專案。每週資料缺少時，也可能呼叫已安裝的 Antigravity CLI 查詢用量，使用 CLI 自己的登入工作階段。
- **OAuth 權限** — 登入目前要求 `userinfo.email`、`userinfo.profile`、`cloud-platform`、`cclog` 和 `experimentsandconfigs`。`cloud-platform` 的授權範圍涵蓋 Google Cloud，權限大於單純查看配額。請依 Google 同意畫面確認授權範圍。
- **模型目錄** — 主動同步 Gemini 模型清單時，`agMonitor.geminiApiKey` 會隨請求送往 Google Gemini API。這個選用欄位存放於編輯器設定，請使用個人設定並留意編輯器的設定同步。請勿將金鑰放在共用工作區設定。
- **自動喚醒** — 啟用排程或手動執行時，會把設定的提示詞、目標模型及必要的請求資訊送給 Google 生成服務，可能消耗額度。請避免在喚醒提示詞放入個資或密碼。
- **本機配額來源** — 使用本機模式時，擴充套件會尋找 Antigravity Language Server 的程序與連線資訊，並向本機服務查詢配額。

Google 服務對上述資料的處理見 [Google 隱私權政策](https://policies.google.com/privacy)。

## 編輯器內的儲存與顯示

- **SecretStorage** 保存 OAuth 用戶端、Google Access Token、Refresh Token，以及與 Token 一起使用的帳號資訊。
- **擴充套件狀態** 保存帳號清單、近期配額歷史、介面偏好、喚醒排程及執行紀錄。排程可包含帳號與自訂提示詞。狀態位於執行擴充套件的編輯器環境。
- **帳號遮罩** 適合用來減少畫面上顯示的帳號資訊。輸出紀錄與錯誤訊息仍可能包含帳號、模型或服務回應的部分內容。分享截圖、診斷資訊及輸出紀錄前，請先檢查內容。

## 移除資料與撤銷存取

1. 在「帳號與自動喚醒」移除 Google 帳號，可刪除該帳號的本機 Token 及帳號清單項目。
2. 在命令選擇區執行 **Antigravity Monitor: Remove Google OAuth Desktop Client**，可刪除匯入的用戶端 ID 和密鑰。原始下載 JSON 由使用者自行管理。
3. 刪除不再使用的喚醒排程，使用執行紀錄區的清除功能刪除歷史紀錄，並在編輯器設定清除選用的 Gemini API Key。
4. 可從 Google 帳戶的第三方連線管理頁撤銷對應 OAuth 應用程式的存取權。 [Google 帳戶第三方連線](https://myaccount.google.com/connections)
