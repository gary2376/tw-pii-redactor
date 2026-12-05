# 模型與執行套件清單

> 建立：2026-11-21；OCR 自託管資產更新：2026-11-22；姓名 NER 模型曾加入（2026-11-22），2026-12-02 已移除（ADR 0037）；人臉模型 YuNet 加入：2026-11-22。下列雜湊以專案內實際部署檔執行 `shasum -a 256` 計算。模型權重授權若來源檔未隨資產提供，明列「待確認」。

| 套件／模型 | 用途 | 版本 | 授權 | 實際大小 | SHA-256 | 來源 |
|---|---|---|---|---:|---|---|
| `ppu-paddle-ocr`（web entry） | 瀏覽器 OCR 前後處理與模型載入 | 6.7.1 | MIT（npm 套件） | 隨 JS bundle | 依 lockfile integrity | `npm:ppu-paddle-ocr@6.7.1` |
| `onnxruntime-web` | 在瀏覽器 WASM 執行 OCR ONNX | 1.31.1 | MIT（npm 套件） | 見下列 runtime 檔 | 依 lockfile integrity | `npm:onnxruntime-web@1.31.1` |
| `public/models/ppocrv6-tiny/det.ort` | PP-OCRv6 tiny 文字定位 | PP-OCRv6 tiny | Apache-2.0（轉檔者模型卡 `license: apache-2.0`，來源 PaddleOCR 為 Apache-2.0，2026-12-02 查證） | 1,882,568 bytes（1.80 MiB） | `2816e82d26a09d6af722492f80f3059d458377c084eca88f34d84ddf9b385580` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/detection/ort/PP-OCRv6_tiny_det.ort` |
| `public/models/ppocrv6-tiny/rec.ort` | PP-OCRv6 tiny 文字辨識 | PP-OCRv6 tiny | Apache-2.0（轉檔者模型卡 `license: apache-2.0`，來源 PaddleOCR 為 Apache-2.0，2026-12-02 查證） | 4,530,048 bytes（4.32 MiB） | `efc46adf1bde1e05b58748268abb0e71791bfa8616c435676bbca13d1ea47767` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ort/PP-OCRv6_tiny_rec.ort` |
| `public/models/ppocrv6-tiny/dict.txt` | PP-OCRv6 tiny 字典 | PP-OCRv6 tiny | Apache-2.0（轉檔者模型卡 `license: apache-2.0`，來源 PaddleOCR 為 Apache-2.0，2026-12-02 查證） | 27,157 bytes（26.52 KiB） | `2f3717bbd530b681b6db3be35cc485e8a41a932b9558b833986bf0894eb21f2d` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ppocrv6_tiny_dict.txt` |
| `public/ort/ort-wasm-simd-threaded.wasm` | ONNX Runtime CPU WASM | 1.31.1 | MIT | 14,848,852 bytes（14.16 MiB） | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` | `https://unpkg.com/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm` |
| `public/ort/ort-wasm-simd-threaded.mjs` | ONNX Runtime WASM loader | 1.31.1 | MIT | 24,738 bytes（24.16 KiB） | `30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3` | `https://unpkg.com/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.mjs` |
| PP-OCRv6 small detection＋recognition | tiny 不足時的可選高準確模型 | 待確認 | 待確認 | 待量測 |  | 待選定不可變 revision |
| `public/models/face-yunet/face_detection_yunet_2023mar.onnx` | 人臉偵測（YuNet，固定 640×640 輸入，12 個輸出） | OpenCV Zoo `face_detection_yunet_2023mar` @ `f12e12798e83` | MIT（opencv_zoo 該模型資料夾 `LICENSE`，Copyright (c) 2020 Shiqi Yu，2026-11-22 查證） | 232,589 bytes（227.1 KiB） | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` | `https://github.com/opencv/opencv_zoo/raw/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx` |

目前 OCR 模型＋字典＋ORT runtime 共 21,313,363 bytes（20.33 MiB），人臉模型 232,589 bytes（0.22 MiB），合計 21,545,952 bytes（20.55 MiB，不含應用 JS）。Hugging Face `resolve/main` 不是不可變 revision；正式發布前仍應鎖定 commit revision（PP-OCRv6 三個檔的授權已於 2026-12-02 查證為 Apache-2.0，見下方「授權聲明」）。

## 取得檔案：`npm run assets`

本檔的 `public/…` 與 `models/…` 路徑都以 `shared/` 為基準。

`public/models/` 與 `public/ort/` 的大檔不進版控（`.gitignore`）。本表是唯一的清單：`scripts/fetch-assets.ts` 逐列讀取「`public/…` 路徑、SHA-256、來源網址」，缺檔或雜湊不符就從來源網址下載，下載後再驗 SHA-256，不符即刪除暫存檔並以非零狀態結束（不會留下未驗證的檔案）。`npm run assets -- --check` 只驗證不下載；`npm run build` 開始前會做同樣的檢查，缺檔或雜湊不符時中止並提示執行 `npm run assets`。新增或更新資產時，先用 `shasum -a 256` 算雜湊，再照同樣的列格式加入本表（路徑與來源網址要放在反引號內）。

**嚴格檢查。** `models/assets.json`（`{ "version": 1, "paths": [...] }`）是明確的預期資產路徑集合，與本表交叉比對；`npm run assets`、`npm run build` 與測試都走同一個 `readAssetManifest`。下列任一情形直接失敗：本表解析出 0 列；本表解析出的路徑集合與 `assets.json` 不完全相同（缺少、多出或重複）；本文提到某個 `public/` 檔案路徑卻沒有被解析成資產列（例如格式略有出入的列）；`assets.json` 格式不合 schema 或為空。因此新增、移除或改名資產時，必須同時改本表與 `models/assets.json`。

## 人臉模型（`face-yunet`）備註
- 來源鎖定到 opencv_zoo commit `f12e12798e8314f7c074a6656816c048dcc95b7a`（2023-06-06，最後一次更動該檔的 commit）；該 commit 與 2026-11-22 時的 `main`（`48b10fa505aeb51fbd127fc60a5c660040e823b7`）取得的檔案位元組相同，SHA-256 一致。檔案以 Git LFS 儲存，`github.com/.../raw/<commit>/...` 會轉址到實際內容（`fetch-assets.ts` 已跟隨轉址並驗雜湊）。
- 這個匯出檔的輸入是固定 `[1,3,640,640]`（以 onnxruntime-web 實測：改成 320×480 會被拒絕），不是動態尺寸。輸入為 BGR、0 到 255、不做減均值或縮放；輸出 `cls_/obj_/bbox_/kps_` 各在步幅 8、16、32 三組（6400、1600、400 個錨點）。本專案不使用 `kps_`（關鍵點）。
- 授權：模型與 OpenCV Zoo 該資料夾為 MIT。公開散布時須附授權文字（`https://raw.githubusercontent.com/opencv/opencv_zoo/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/LICENSE`）；2026-12-02 已逐字放進 `THIRD_PARTY_NOTICES.txt`（專案 public 資料夾內） 第 1 節。訓練資料（WIDER Face）條款未在本專案查證。

## 授權聲明（2026-12-02）
- 所有需隨發布包附上的授權文字集中在 `THIRD_PARTY_NOTICES.txt`（專案 public 資料夾內）（build 後在站台根目錄 `/THIRD_PARTY_NOTICES.txt`，頁尾有連結）：YuNet（MIT）、PP-OCRv6 tiny（Apache-2.0）、onnxruntime-web（MIT）、ppu-paddle-ocr（MIT）。YuNet、PP-OCRv6 與 ppu-paddle-ocr 的授權全文逐字取自上游原檔，不自行改寫；onnxruntime-web 的上游 LICENSE 原檔取不到，只附 MIT 標準文字與 npm 檔頭的版權行（見聲明內說明）。
- PP-OCRv6 tiny：Hugging Face 轉檔倉庫 `snowfluke/ppu-paddle-ocr-models` 模型卡寫 `license: apache-2.0`，並寫明模型取自 PaddleOCR；PaddleOCR 倉庫 LICENSE 為 Apache-2.0，且沒有 NOTICE 檔（2026-12-02 查證）。轉檔（Paddle 轉 ORT）由轉檔者完成，本專案沒有改權重。
- onnxruntime-web：上游倉庫的 LICENSE 原檔在 2026-12-02 無法取得（GitHub 回 404），版權行取自 npm 套件內檔案標頭「Copyright (c) Microsoft Corporation」，授權依 `package.json` 為 MIT。
- 姓名模型（BERT-mini 中文 NER）已於 2026-12-02 移除（ADR 0037）：訓練資料條款未知，且效果不佳；聊天暱稱與顯示名稱改由使用者手動標註。
- 沒有解決的部分：YuNet 的訓練資料（WIDER Face）條款未查，授權聲明不對訓練資料作任何主張。
