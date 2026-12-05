# 你看不到

遮蔽台灣個資的免費工具（專案名 tw-pii-redactor）：文字和截圖都在自己的裝置上打碼，不上傳、不登入。

這是輔助工具，不保證找出所有個資。分享前請自己再看一遍。

## 為什麼做

現在很多人把整段對話或截圖直接貼給 AI、客服或社團，裡面常有身分證、手機、帳號。自己一個個塗容易漏，交給別人的伺服器處理又是多一次外洩風險。

## 畫面

以下都是合成的示範資料。

**文字**：貼上就偵測，逐項勾選，一鍵複製。

![文字遮蔽：左邊原文，右邊偵測清單與遮蔽預覽](docs/diagrams/web-text.png)

**圖片**：本機文字辨識後標出建議框，可取消或手動補框，下載實心黑框的新圖。

![圖片打碼：左邊建議框，右邊打碼預覽](docs/diagrams/web-image.png)

## 如何執行

需要 Node.js 22.13 以上的 22 版、24 版，或 26 以上。

```bash
npm install
npm run assets            # 下載模型並驗證 SHA-256
npm run dev               # 開發模式
npm run build             # 正式版輸出到 dist/，部署在網站根目錄
```

離線使用需要正式版，且首次連線並完成快取後才可用。

## Chrome 擴充功能

已上架 Chrome 線上應用程式商店：[安裝「你看不到」](https://chromewebstore.google.com/detail/%E4%BD%A0%E7%9C%8B%E4%B8%8D%E5%88%B0%EF%BD%9C%E6%9C%AC%E6%A9%9F%E5%80%8B%E8%B3%87%E6%89%93%E7%A2%BC/hinmeaabcnimpbbppmjnamjpniboljga)

在網頁上直接用右鍵遮蔽選取的文字或輸入框內容、截取目前畫面打碼，也可開側邊欄處理文字和圖片。一樣在自己的電腦上處理，不上傳。資料處理方式見[隱私權政策](PRIVACY.md)。

## iOS App

需要 Xcode 與 iOS 17 以上。尚未上架。

```bash
npm install
npm run build:app
open app/NiKanBuDao.xcodeproj
```

在 Xcode 選模擬器，或設定自己的開發團隊後裝到手機。可從「照片」按分享直接打碼。

## 範圍

**做**：身分證與居留證、護照、手機、市話、信用卡、銀行帳號、車牌、地址、email、統編、生日、LINE ID、驗證碼、API 金鑰、訂單與物流單號、姓名、人臉；證件模式（遮蔽辨識到的文字與人臉等）；人工補遮；離線使用。

**不做**：

- 不上傳、不登入、不收集使用資料。
- 不保證找得全。
- 不猜沒有標籤的人名、聊天暱稱與聊天室標題，請手動遮。
- 網頁版不支援手機瀏覽器與 Safari。

**常見漏網**：小臉與側臉、簽名、條碼、重疊旋轉的卡片、看不清楚的浮雕卡號。

## 授權

程式碼採 [MIT 授權](LICENSE)。第三方模型與套件各依其授權，見 [`shared/models/MANIFEST.md`](shared/models/MANIFEST.md) 與 [`THIRD_PARTY_NOTICES.txt`](shared/public/THIRD_PARTY_NOTICES.txt)。
