# Antigravity Quota Monitor

在 Antigravity IDE 內查看模型配額、補充時間和剩餘倒數，減少工作途中碰到配額限制的機會。這是為 VS Code 相容編輯器開發的非官方擴充套件，與 Google 無隸屬或背書關係。

## 功能

- 在儀表板查看各配額池的 **5 小時**與**每週**剩餘額度，並在分段刻度條和雙弧儀表之間切換。資料來源有回傳時間時，會一併顯示補充或重置時間和倒數。
- 從狀態列快速查看配額，設定低額度通知，或在儀表板展開模型明細及近期消耗趨勢。帳號方案、AI 點數和模型清單依資料來源提供的資訊顯示。
- 管理多個 Google 帳號，或改用編輯器的本機 Language Server 資料來源。可選擇使用自己的 Gemini API Key 更新模型目錄。
- 建立、啟用、停用或刪除自動喚醒排程，並查看執行紀錄。支援固定時段、星期與 Cron 排程。

## 安裝

在編輯器開啟「擴充套件」面板，從更多操作選單選擇 **Install from VSIX...**，選取打包完成的 `antigravity-quota-monitor-1.0.0.vsix`。若編輯器未立即載入擴充套件，可從命令選擇區執行 **Developer: Reload Window**。一般 VS Code 也可以用 `code --install-extension <VSIX 檔案>` 安裝。

## 連線與配額來源

### Google 授權帳號

1. 在自己的 Google Cloud 專案設定 OAuth 同意畫面，建立 **Desktop app** 類型的 OAuth 用戶端，並下載憑證 JSON。如果專案處於測試狀態，請依 Google 的設定將登入帳號加入測試使用者名單。 [Google 桌面應用程式 OAuth 指南](https://developers.google.com/identity/protocols/oauth2/native-app)
2. 將 JSON 檔保存在專案目錄外。在儀表板的「帳號與自動喚醒」按「登入 Google (Gmail) 帳號」，首次會要求選取該 JSON，再開啟瀏覽器完成授權。也可以先用 **Antigravity Monitor: Import Google OAuth Desktop Client** 匯入。
3. 升級自含有內建 OAuth 設定的版本，或更換 OAuth 用戶端時，請用新憑證重新登入原有帳號。擴充套件將匯入的設定與帳號 Token 儲存在編輯器的 SecretStorage。

Cloud Code 的配額查詢和自動喚醒使用 Google 的內部端點。OAuth 登入成功後，配額資料及自動喚醒仍取決於 Google 是否允許該專案、OAuth 用戶端和帳號存取這些端點。若每週資料未回傳，畫面會標示資料缺少或無法顯示完整配額。若要向他人提供共用 OAuth 用戶端，請先確認適用的 Google 政策、權限以及驗證要求。 [Google OAuth 2.0 政策](https://developers.google.com/identity/protocols/oauth2/policies)

### 本機 Language Server

在設定將 `agMonitor.quotaSource` 設為 `local`，即可嘗試讀取同一台主機上的 Antigravity Language Server 配額。可取得的資料依編輯器版本與本機工作階段而異。

### 自動喚醒

在「帳號與自動喚醒」新增排程，選擇執行時段、帳號與模型。定時執行仰賴編輯器與擴充套件執行中。喚醒會實際送出模型請求，可能消耗額度。排程的額度條件在取得相符的配額資料時生效，手動執行會略過這些條件。詳見 [隱私說明](PRIVACY.md)。

## 常用指令

在編輯器的命令選擇區搜尋 **Antigravity Monitor**。

| 指令 | 用途 |
| --- | --- |
| `agMonitor.openDashboard` | 開啟儀表板，macOS 使用 `Cmd+Alt+Q`，其他平台使用 `Ctrl+Alt+Q` |
| `agMonitor.openQuickPick` | 查看配額快速總覽 |
| `agMonitor.refresh` | 立即更新配額，macOS 使用 `Cmd+Alt+R`，其他平台使用 `Ctrl+Alt+R` |
| `agMonitor.signInGoogle` / `agMonitor.switchAccount` / `agMonitor.removeAccount` | 登入、切換或移除 Google 帳號 |
| `agMonitor.importGoogleOAuthClient` / `agMonitor.removeGoogleOAuthClient` | 匯入、更換或移除本機 OAuth 用戶端 |
| `agMonitor.syncGeminiCatalog` | 使用 `agMonitor.geminiApiKey` 同步 Gemini 模型清單 |
| `agMonitor.togglePrivacyMask` | 切換介面中的帳號遮罩 |
| `agMonitor.triggerWakeupNow` | 手動執行已啟用的喚醒排程 |
| `agMonitor.showLogs` | 查看輸出紀錄 |

## 開發與打包

使用 Node.js 22 與 npm 安裝鎖定版本的依賴、執行測試及建置。打包會自動執行 `vscode:prepublish` 產生正式建置。

```bash
npm ci
npm --prefix webview-ui ci
npm run typecheck
npm test
npm run build
npx --yes @vscode/vsce package --allow-missing-repository --no-rewrite-relative-links
```

## 隱私與授權

- [隱私說明](PRIVACY.md)
- [專案授權（MIT）](LICENSE)
- [第三方授權聲明](THIRD_PARTY_NOTICES.md)
