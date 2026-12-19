# DECISIONS - Sakura Welfare Platform

## Active Decisions

### D001 - Mother Site Owns Employee Verification

Employee verification is performed by the mother site. The child site must not become the authority for employee number and birthday validation.

Reason: mother site already owns roster and member identity.

### D002 - Mother Site Owns Point Records

Point insert, deduction, and query are performed through mother-site APIs. The child site may record redemption and operation logs, but it must not create an independent point authority.

Reason: avoids split balances and inconsistent member records.

### D003 - Child Site Owns Vendor Workflows

Vendor registration, documents, review status, micro-site, partner store listing, POS redemption, and welfare-specific content are owned by the Sakura child site.

Reason: vendor workflows are Sakura-specific and should not pollute the mother-site shared structure.

### D004 - Vendor Login Uses Account/Password First, LINE Login Optional

Vendor backend login uses vendor account/password as the primary method. LINE Login is retained as an optional binding and quick-login path for vendors or users who are willing to bind their LINE identity.

Rules:

- Vendor registration must not require LINE Login.
- System operators may create vendor records and accounts for large vendors that will not self-register from a personal phone.
- Vendors who do not want to use their own phone can operate through account/password.
- Vendors who agree to bind LINE can later use LINE Login for faster access and LIFF-only capabilities.
- LINE/LIFF is still required when a feature needs LINE identity, share target picker, or scanner capability.

Reason: large vendors may be created by system operators and may not personally apply through LINE. Some users are unwilling to use their own mobile LINE account for registration or daily operation, so account/password must remain a complete operational path.

### D005 - LIFF Is Used for Identity and Scanner Capabilities

LIFF should be used for pages that require LINE identity, share target picker, or camera scanner. It should not be forced into every backend page.

Reason: reduces redirect loops and makes vendor account login more stable.

### D006 - Vendor Micro-site Is Public Presentation, Not Full E-commerce

First phase vendor micro-site provides store presentation, business notes, address, phone, LINE link, website/social links, offers, and POS entry. Full menu/DM AI generation is deferred.

Reason: current priority is registration, approval, visibility, and redemption.

### D007 - AI OCR/Menu-DM Is Deferred

AI menu/DM upload and generated showcase are hidden or treated as next-phase work until extraction quality, progress UI, and review flow are stable.

Reason: incomplete extraction can create poor vendor content and review burden.

### D008 - Rich Menu Projects Are Stored in D1

Rich Menu projects, alias IDs, deployed richMenuIds, and switch diagnostics should be stored in D1.

Reason: avoids three-layer drift between local editor state, LINE alias, and admin rules.

### D009 - Replacing Rich Menu Image Must Preserve Hot Areas

When editing an existing Rich Menu project, uploading a new image must preserve current hot-area bounds and actions. Only the background image changes.

Reason: changing visual assets should not force redoing coordinate mapping.

### D010 - Admin UID Whitelist Controls Backend Access

Admin backend access should be controlled through UID whitelist and roles. Account/password can be added where required, but role source must be explicit.

Reason: LINE OA admin and welfare committee workflows need traceable operators.

### D011 - POS Discount Rules Must Come from Backend

Vendor POS should calculate payable amount from backend discount rules. Vendor enters original amount and optional note, not arbitrary final discount.

Reason: prevents inconsistent accounting and manual abuse.

### D012 - Member-Facing Record Pages Must Hide Internal IDs

Member record pages should show store, time, original amount, payable amount, and discount. UID, internal source labels, and empty notes should not be shown.

Reason: member UI should be clean and non-technical.

### D013 - Activity Check-in Has No Point Reward in Current Scope

Activity QR check-in records attendance only. It does not grant points.

Reason: requested event flow is attendance statistics, not reward mechanics.

### D014 - Medical Providers Are an Independent Public Category

Medical partners appear in category filters and also have an independent medical provider entry.

Reason: medical benefits are high-interest and should not be buried inside generic vendor categories.
### D015 - Post-Binding Operations Run on Child Site

After the mother site completes employee verification and LINE binding, Sakura-specific operations may run on the child site.

The mother site remains the authority for employee verification, roster identity, and point records. The child site may store a synchronized binding result and use it for:

- Rich Menu identity assignment.
- Employee-only page access.
- Language-specific welfare entry.
- Vendor discount eligibility.
- Activity check-in visibility.
- Member consumption and activity records.

Reason: verification authority stays centralized, while Sakura welfare operations remain fast and controllable in the child-site D1/LIFF workflow.

### D016 - Identity and Transaction Gates Before New State-Changing Features

New routes or features that depend on Sakura identity must first map the actor to a normalized role: visitor, employee, foreign_employee, vendor_pending, vendor_approved, admin, or manager.

New state-changing features must define actor, permission, scope, idempotency, stored result, audit, and correction path before production use.

Reference documents:

- `docs/identity-and-permission-model.md`
- `docs/transaction-safety-checklist.md`

Reason: the platform now has enough LINE, LIFF, vendor, employee, admin, POS, and activity flows that ad hoc checks can create inconsistent access and duplicate records.

### D017 - Vendor Micro-site Is Public, Vendor Workbench Requires Auth

Vendor micro-sites may remain public because they are presentation pages for employees, visitors, and LINE list browsing.

Vendor workbench, POS redemption, QR check, and any vendor-only operation must require one of the explicit vendor auth paths:

- Valid vendor portal token issued by vendor account/password login.
- Valid LINE identity signature that matches the approved vendor.

Public vendor pages must not expose a direct workbench entry unless the backend confirms canEdit.

Reason: a public store page can be shared, but redemption and editing are state-changing vendor operations. They must not be reachable by guessing a vendor_id.
### D018 - Child Site May Pull Mother Roster Only for Reconciliation

The child site may call the mother-site employee roster API only as a reconciliation tool for existing child CRM rows that already contain both LINE User ID and employee number.

This pull-sync does not replace mother-site employee verification, does not validate birthday, and must not create a new employee authority inside the child site.

Reason: the mother site remains the authority for employee verification, but the child site needs an operational recovery path when callback sync is delayed or historical CRM rows are incomplete.

### D019 - Approved Vendor LINE Binding Uses Vendor Master as Authority

After a vendor is approved, the Sakura child site must keep vendor approval state synchronized across admin review, LINE OA `廠商專區`, vendor portal, POS, and public store/listing routes.

Rules:

- `welfare_vendors` is the authority for vendor approval status and valid vendor LINE UID fields.
- `welfare_vendor_line_sessions` is only a conversational session cache and must not override a valid approved vendor master binding.
- When an approved vendor record contains a valid LINE UID, the child site should refresh or repair the matching `welfare_vendor_line_sessions` row.
- Values that do not look like LINE User IDs, such as phone numbers accidentally stored in LINE fields, must not be treated as a completed LINE binding.
- If a session row points a LINE UID to a vendor that is already bound to another LINE UID, the direct vendor master match wins.

Reason: admin approval, vendor LINE keyword access, and storefront/POS routes must not drift. A stale LINE session cache previously caused an already-approved vendor to see the "not approved or not bound" message in LINE.

#

### D020.1 - Visitor Homepage Is Explicitly Selected From Rich Menu Project Library

- A Rich Menu alias identifies the page itself and is used for switching or identity binding.
- The visitor default homepage is not inferred from alias text.
- The selected visitor homepage is stored as one D1 system setting: `rich_menu_default_home_project_id`.
- The Rich Menu file library must show a selectable `訪客預設首頁` checkbox so operators can choose exactly one default project.
- Employee, vendor, and admin menus remain controlled by `Rich Menu 身分綁定`, not by the visitor default checkbox.

## D020 - Rich Menu Global Default Is Visitor-Only

Rich Menu deployment must not change the LINE global default menu unless the operator explicitly requests it for the visitor homepage menu.

Rules:

- The only allowed global default alias is `guest_zh`.
- Employee menus (`twmem-menu`, `indo-menu`, `taimem-menu`) are applied through employee binding and language rules.
- Vendor menus (`vendor_pending`, `vendor_approved`) are applied through vendor application/review state.
- Admin menus are applied through UID whitelist and role rules.
- Deploying or updating a Rich Menu project should update D1 project metadata and LINE alias, but should not reset all users to that menu.

Reason: LINE global default affects every user who does not have an individual linked Rich Menu. Treating every deploy as default caused page refresh or redeploy flows to behave like the wrong homepage.
## Decision Update Rule

New major product or architecture decisions must be added here before implementation, especially if they affect identity, points, review authority, deployment, LIFF behavior, or data ownership.






### D021 - Mother Check-in Keyword Does Not Bind on Child by Time Guessing

`櫻花報到` 是母站關鍵字，不是子站 webhook 關鍵字。子站不可用子站訊息文字、顯示名稱或報到時間推測員工綁定。

子站員工綁定只接受兩種可靠來源：

- 母站 callback / sync payload 明確提供有效 LINE UID，例如 `line_user_id` 或 `line_id`，且格式為 `U...`。
- 母站 `employee_code` 對上子站既有 CRM 員工列，且該列已經有有效 `line_user_id`。

母站 `user_id` / `User ID` 與 `line_checkin_datetime` 只作稽核欄位，不作自動綁定依據。

Reason: 避免跨系統用時間或姓名猜測造成錯綁，Rich Menu 身分選單必須只依可靠 LINE UID 套用。

### D022 - Mother User ID May Resolve Through Explicit Point Ledger Mapping

母站 `櫻花報到` 若只在員工表提供 WordPress `User ID`，子站仍不可用姓名或報到時間猜測 LINE UID。

唯一允許的補救路徑是：使用母站點數列表 API 的明確資料列，將 `user_id` 對應到同列的 `LINE_user_id`，再寫回子站 CRM 與員工綁定。

Rules:

- `user_id -> LINE_user_id` 必須來自母站點數帳本同一筆資料列。
- 找不到點數帳本對應時，不自動綁定。
- 不使用顯示名稱、報到時間、訊息時間或相似文字做推測。
- 此路徑只用於補同步與 Rich Menu 套用，不改變母站仍為員工驗證權威的決策。

Reason: 母站畫面可看到內部 User ID，但子站需要 LINE UID 才能套用 Rich Menu；點數帳本若已有明確對應，可作為安全反查來源。

### D023 - GitHub Verification Is Automatic, Production Deployment Is Manual

- Pull Request 與 main push 只執行 Sakura Worker 語法、綁定與差異檢查。
- 正式 Cloudflare Worker 部署只能從 GitHub Actions 手動執行，並固定使用 wrangler.sakura-welfare.toml。
- GitHub workflow 不執行 D1 migration，也不寫入 Remote D1。
- Cloudflare API token 與 account ID 僅存放於 GitHub Actions secrets，不得提交至 repository。

Reason: GitHub 應保存可部署原始碼與驗證紀錄，但一般程式提交不應自動改動正式福利平台或資料庫。

### D024 - 活動抽獎依每場活動設定是否納入眷屬

- 預設每位已報名並簽到的在職綁定員工一個抽獎名額。開放攜眷的活動可在「抽獎與獎項」選擇依實到人數計入眷屬。實到 4 人會產生 A、A-1、A-2、A-3 四個獨立名額。
- 攜眷模式遇到未記錄實到人數的歷史簽到，僅計入已簽到的員工本人。首次正式開獎前顯示筆數並要求核對，不使用報名人數推算。
- 首次正式開獎鎖定名單和中獎規則。結果、領獎、缺席補抽和操作者寫入獨立抽獎紀錄，試抽不留紀錄。抽獎沿用活動管理的權限範圍。
- 每場活動可上傳 20 MB 以下的 MP4，或使用隨 Worker 發布的 10 秒預設過場。自訂影片放在活動專屬的私有 R2 路徑。影片在結果取得後播放，可略過，播放失敗時仍可顯示結果。
- LINE 一對一聊天室的「儀表板／儀錶板」提供「抽獎設定」入口。登入後選擇權限範圍內的活動，並使用現有「抽獎與獎項」介面。
- 現場投影在同一台電腦另開視窗。管理頁只傳活動、獎項、過場及遮蔽姓名的得獎結果，投影頁無抽獎操作。投影視窗與管理頁同步，顯示由管理頁控制。
- 現場投影單人放大顯示，多人每頁最多九位，由主持人翻頁。中獎名單的 Excel／CSV 可選目前獎項或全場，只列有效中獎者。完整抽獎紀錄保留缺席與補抽歷程。

### 活動超額報到

- 活動編輯可開啟「允許實到超過報名人數」。預設關閉。開啟後，員工掃活動 QR 可填當日實到總人數（含本人），原報名資料保留。複製草稿由預設關閉開始。
- 「超額人員納入攜眷抽獎」由抽獎設定獨立控制，預設只計入已出席且在原報名人數內的名額。找不到原報名總人數時，預設僅計員工本人。僅員工抽獎仍是一人一個名額。
- 首次正式開獎鎖定名單與規則。舊版已鎖定的抽獎及舊簽到紀錄維持原計法。

### D025 - 過往活動可複製為草稿

- 活動列表總覽使用現有活動管理權限，預設顯示已結束與關閉的活動，封存活動可從「已隱藏」篩選。
- 複製帶入活動內容、封面、對象、所屬社團與最新報名表。新活動使用草稿狀態和新 QR，活動、報名與簽到時間須重新設定。報名、簽到、抽獎紀錄與 LINE 關鍵字留在原活動。
- 編輯複製草稿時，沿用的活動內容、可見對象和報名欄位以藍字提示。若首次讀取失敗，重試仍開啟同一份草稿。
- 隱藏沿用封存狀態，停止新報名和簽到，保留活動與既有紀錄。隱藏和恢復顯示具操作紀錄與防重送。恢復時回到隱藏前的狀態，舊封存活動恢復為關閉。

### D026 - 福利品商城逐次核對員工名冊

- 商品列表、受保護照片及購買申請均要求有效 LINE 綁定、在職員工身分與目前員工名冊中的對應工號。工號以已驗證 LINE 帳號綁定的員工紀錄為準。送單交易在保留庫存前再次核對名冊。
- 此規則只適用福利品商城。母站的員工驗證及綁定流程沿用既有規則，商城紀錄及工作人員處理舊申請的權限照常保留。
- 福委會管理員可唯讀預覽員工商城。預覽與員工商城共用商品、價格及上下架規則，照片仍須經管理員驗證。預覽不讀取員工申請或提供送單。

### 活動限定對象

- 具活動及員工名冊管理權限的管理員可按廠別、部門、姓名或工號勾選人員。限定對象與角色型可見對象互斥。活動儲存勾選的工號，日後名冊增加人員時須另行加入。
- 活動列表、報名與簽到核對現有名冊和已驗證的 LINE 綁定。管理員移除對象只終止後續存取，保留已產生的報名及簽到紀錄。
- 選取名單沿用活動的可見對象欄位，不需新增 D1 遷移。開始使用限定活動後，退版需保留同樣的後端可見規則。

### 員工自行掃碼簽到顯示國籍別

- 簽到完成及重新開啟結果時，以已驗證的 LINE 帳號和唯一有效的員工工號關聯，讀取員工名冊的身分類別欄位作為國籍別。
- 找不到唯一名冊資料時顯示「名冊未提供」。國籍別僅供當次畫面顯示，簽到紀錄沿用原欄位。

### 後台活動名單與匯出顯示員工名冊資料

- 活動管理員只可查看權限內的活動。報名、簽到名單與 Excel／CSV 依已記錄的 LINE 身分、有效綁定與唯一工號讀取現行員工名冊。
- 報名名單每頁載入 50 筆。姓名或工號查詢涵蓋目前活動的所有報名，查詢結果保留簽到狀態，活動總數與完整名冊下載仍涵蓋整場活動。
- 名冊姓名顯示中文姓名與本名。匯出保留 LINE 顯示名稱、原報名答案及簽到資料，另列「名冊姓名」和「國籍別」。無唯一對應時使用既有顯示名稱，並將名冊欄位留白。

### 活動快速建立與獨立測試

- 快速建立預選 2026/12/19 聖誕活動，可從活動列表總覽改選有管理權的未隱藏活動。以台北日期平移活動、報名及簽到時間，確認後沿用既有複製流程建立未公開草稿。若表單版本已變更，須重新選取。新草稿預設不允許超額報到。
- 獨立測試只讀取授權活動設定及最新表單，略過報名與簽到時段。測試 QR 僅開啟管理員測試頁。每個分頁最多暫存 20 筆虛構資料，不寫入活動、報名、簽到或抽獎紀錄，不寄送通知。
- 測試與實際名冊共用人數規則及 Excel／CSV 欄位。匯出預覽顯示前 20 筆，欄名涵蓋歷次表單，未簽到的實到人數留白。

### 活動名冊與中獎結果合併匯出

- 有正式中獎結果時，預覽、Excel 與 CSV 依開獎鎖定的報名編號及抽獎名額對應員工。本人與各眷屬獎項分欄標記在同一筆報名，不增列出席人數。Excel 另附逐獎的「中獎名單」工作表。
- 待領獎、已領獎均列入，試抽及因缺席而補抽的原結果不列入。沒有正式結果時沿用原名冊格式。

### 活動獎項 Excel 匯入

- 「獎項管理」提供兩欄 .xlsx 範本。瀏覽器先讀取獎項名稱、名額並預覽，只在確認後傳送資料列。每次最多 100 項，單項名額沿用 1 至 1,000。
- 僅新增獎項，不覆蓋既有獎項或抽獎結果。重複或無效資料整批退回，沿用活動權限、版本檢查、單次操作識別與單筆寫入。

### 廠商自助找回帳密

- 登入頁只需原登記信箱，沒有統一編號也能申請。確認信箱前不透露帳號、品牌或是否有登記。共用信箱驗證後可選品牌，每次限重設一家。沒有可用信箱時由福委會人工核對。
- LINE 私聊的「帳密管理」限可管理該品牌的主要聯絡人，未指定時採原申請人。再次驗證 LIFF 身分，寄到該品牌原登記信箱。品牌操作權限、QR 或綁定序號均不能代替信箱驗證。
- 連結從申請起有效 15 分鐘，主動按下驗證才交換為單次重設權杖，D1 只存摘要。重設時同步撤銷同封信的其他授權。新密碼採加鹽 PBKDF2，舊帳密沿用至主動換密碼，不批次回填。舊廠商登入憑證於重設後失效，LINE 綁定保持不變。
- 啟用前須套用 `0060_vendor_account_recovery.sql`，核對 `SAKURA_PUBLIC_ORIGIN`、廠商登入簽章密鑰及寄信設定。寄信使用 `RESEND_API_KEY` 或 `EMAIL_API_KEY`，寄件者使用 `VENDOR_RECOVERY_EMAIL_FROM` 或 `WELFARE_SHOP_EMAIL_FROM`。寄件網域請停用連結追蹤，以保留一次性驗證連結。
- 新廠商送件及核准前須有聯絡 Email，格式與帳密找回一致。從 LINE 開啟申請時可先保留待填資料，再到申請表填寫。已核准且原先未留信箱的廠商仍可編輯既有資料。

### 分眾推播的多張圖片

- 編輯器可一次選取多張圖片、逐張新增、排序及移除。純圖片最多 5 張，含文字最多 4 張。
- 草稿保留圖片順序。立即推播與預約推播使用管理員確認過的同一份有序訊息內容，圖片或順序變更後須重新預覽。既有單張圖片草稿可繼續使用。
