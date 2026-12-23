# COREXIA テーブル設計図（No.117 改訂第3版）

本設計図は、2026-07-27 決定の業務前提・シロ作成の7月ER図案（`QA id=120`）・2026-12-07 田中さん確認事項・2026-12-10 シロ精査（`QA id=233` 全21項目）・2026-12-11 田中さん決定4点に加え、**2026-12-14 シロ精査指摘（`QA id=240` 全9項目）**・**2026-12-14 田中さん決定6点（`QA id=242`）**・**2026-12-22 決算任意締日対応（`No.124` / `QA id=248`）**・**請求控え分割保存（`No.123` / `QA id=238・239`）** をすべて反映した **No.117（土台の設計図）改訂第3版** です。

土台の作り変え（`No.2・3・4・6・8・11・12・58・80・108・118・119`）はすべてこの設計図に揃えて実施します。

---

## 1. 設計の基本原則（合言葉）

1. **名前（文字）ではなく背番号（ID）で繋ぐ**
   - 顧客・現場・資材・単価ルール・伝票・見積・請求・入金の紐付けはすべて ID 参照を正本とする。
   - 印刷・履歴閲覧時のスナップショット表示名（`customerName`・`siteName`・明細 `name` 等）は「表示の控え」として持つが、照合・集計の鍵には使わない（未登録現場 `siteMode: 'free'` の自由入力文字のみ例外として検索・集計対象に含める）。
2. **Firestore に適した構造・1MiB 上限の遵守・現実の `firestore.rules` 制約の織り込み**
   - 伝票・見積・発注の明細は親ドキュメント内の `items[]` 配列として保持し、**明細1行ごとに不変の固有背番号 `lineId`（UUID等）** を持たせる（2026-12-10 実測で伝票最大211行＝約179KB／上限1MiBの17%）。
   - **請求確定後も変化し得る明細単位の値（仕入値/仕入状態・返品累計数・都度品のマスタ昇格先）は `items[]` の外に `lineId` キーのマップ（`lineCosts`・`lineReturns`・`linePromotions`）として分離**する。これにより、`firestore.rules` は配列内の個別要素ループ（式上限1,000に約35行で到達）を使わず、「`items` と金額欄は不変・許可トップレベルキーのみ変更可」という単純かつ堅牢な規則で211行以上の伝票も確実に保護できる（`QA id=240` 1つ目）。
   - **請求書の印刷控えは1文書に詰め込まない**。新設計では **`invoices/{invoiceId}/pages/{0001..N}` サブコレクション** へ1ページ＝1文書で分割保存し、全ページ保存完了＋確定後に印刷する。
   - Firestore には外部キー制約・配列内要素制約・トランザクション内 `query()` が無いため、**`firestore.rules`（トップレベル欄ロック・楽観ロック `version`・役割権限・`getAfter` による取消連動）** と **サービス層（`firebaseService.ts` の `runTransaction`・`writeBatch`・ロック札コレクション `invoiceLocks` / `uniqueLocks`）** の役割分担を明確にして整合性を担保する。
3. **本稼働を守りながら作業場で作る（プッシュ・デプロイ運用）**
   - テーブル構造を変える工事のコミットは **会社リポジトリ（`daiei-kanki`）のみ** へプッシュする。毎日使っている田中さん側（`megatanakan-blip`）へ入れるのは、緊急時またはシロが質問箱で明示依頼した時のみとする（`QA id=210・212`）。
   - **`firebase.json` は Hosting と同時に `firestore.rules` もデプロイし得る設定**になっているため、全画面の書き手を新構造・`version` 送信へ切り替え終えるまでは `firestore.rules` を本番へ適用しない（デプロイ手順で `--only hosting` と `--only firestore:rules` を明示分離する）。

---

## 2. 全体関係図（ER図）

※外部キーが任意（`null` 許容）の関係はすべて親側を `|o` で表記。

```mermaid
erDiagram
    CUSTOMERS ||--o{ SITES : "登録現場を持つ"
    CUSTOMERS ||--o{ PRICING_RULES : "顧客別単価"
    CUSTOMERS ||--o{ SLIPS : "取引伝票"
    CUSTOMERS ||--o{ ESTIMATES : "見積書"
    CUSTOMERS ||--o{ INVOICES : "一括請求(顧客単位)"
    CUSTOMERS ||--|| INVOICE_LOCKS : "有効請求・期間重複札"
    CUSTOMERS ||--o{ PAYMENTS : "入金記録"
    CUSTOMERS ||--o{ LEDGER : "売掛記帳"

    SITES |o--o{ PRICING_RULES : "現場別特値(任意)"
    SITES |o--o{ SLIPS : "登録現場(任意)"
    SITES |o--o{ ESTIMATES : "登録現場(任意)"

    MATERIALS ||--o{ PRICING_RULES : "対象資材(必須)"
    MATERIALS |o--o{ SLIPS : "明細行items[].materialId(都度品null可)"
    MATERIALS |o--o{ ESTIMATES : "明細行items[].materialId(手入力null可)"
    MATERIALS |o--o{ PURCHASE_ORDERS : "明細行items[].materialId(都度品null可)"

    ESTIMATES |o--o{ SLIPS : "採用で伝票化・分納可(estimateId)"
    INVOICES |o--o{ SLIPS : "確定請求に束ねる(invoiceId)"
    INVOICES ||--o{ INVOICE_PAGES : "控えサブコレクション(pages)"
    INVOICES |o--o{ PAYMENTS : "確定時に未消込入金を紐付(invoiceId)"
    INVOICES |o--o{ LEDGER : "売掛台帳連携(invoiceId任意)"
    PAYMENTS |o--o{ LEDGER : "入金記帳(paymentId任意)"

    ROLES ||--o{ USERS : "役割権限(roleId)"

    CUSTOMERS {
        string id PK "顧客ID"
        string name "顧客名(重複登録不可)"
        string normalizedName "正規化名(法人格除外・uniqueLocks連動)"
        number closingDay "締め日(1-28 / 末締めはnull)"
        boolean isEndOfMonth "末日締めフラグ(未登録もtrue)"
        string email "請求書送付メール"
        boolean isArchived "論理削除フラグ(物理削除禁止)"
        string mergedIntoId "統合先顧客ID(任意)"
        number version "楽観ロック番号(必須+1)"
        number updatedAt "更新日時"
    }

    SITES {
        string id PK "現場ID(移行時はcustomers.sites[].idを引継)"
        string customerId FK "顧客ID(必須)"
        string name "現場名"
        string periodLabel "着工時期等(同名別時期の区別)"
        boolean requireSpecialPricing "特別単価対象"
        boolean requireSeparateBilling "一括請求内で御計算書を別掲・強調する印"
        boolean isClosed "現場完了フラグ"
        boolean isArchived "論理削除フラグ"
        string mergedIntoId "統合先現場ID(任意)"
        string notes "備考"
        string inviteCode "LINK招待コード(蓋中)"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    MATERIALS {
        string id PK "資材ID"
        string category "分類"
        string name "品名"
        string manufacturer "メーカー"
        string model "型式"
        string dimensions "寸法"
        string size "規格"
        string itemClass "normal / adjustment"
        string adjustmentType "discount / damage / other / null"
        string unit "単位"
        number listPrice "定価"
        number sellingPrice "標準売価"
        number costPrice "標準仕入値"
        number previousListPrice "旧定価(改定時退避)"
        number previousCostPrice "旧仕入値(改定時退避)"
        string priceUpdatedDate "価格改定日"
        number scheduledListPrice "予告改定:新定価"
        number scheduledCostPrice "予告改定:新仕入値"
        number scheduledSellingPrice "予告改定:新標準売価"
        string scheduledPriceDate "予告改定:予定日"
        number quantity "在庫数(当面触らない)"
        string location "棚番"
        string notes "備考"
        string sourceUrl "参照URL"
        boolean isArchived "論理削除フラグ(物理削除禁止)"
        string mergedIntoId "統合先資材ID(任意)"
        number version "楽観ロック番号(No.23)"
        number updatedAt "更新日時"
    }

    PRICING_RULES {
        string id PK "一意ID: rule_{customerId}_{siteId|ALL}_{materialId}"
        string customerId FK "顧客ID(必須)"
        string siteId FK "現場ID(nullは顧客共通)"
        string materialId FK "資材ID(実在必須)"
        string method "fixed_price / percent_of_list / profit_margin"
        number value "金額または率(範囲制限あり)"
        number version "楽観ロック番号"
        number updatedAt "更新日時"
    }

    SLIPS {
        string id PK "伝票ID"
        string groupId "受注束ねID(outbound/provisional/reslipのみ)"
        string slipNumber "伝票番号(既存不変・新規はcounters採番)"
        string type "outbound / provisional / return / reslip"
        boolean isBillingBase "請求集計対象(provisional/returnのみtrue)"
        string date "出庫日・納品日・返品日(1伝票1日付)"
        string orderDate "受注日"
        string shippingDate "出庫希望日(任意)"
        string customerId FK "顧客ID(必須・台帳登録先行)"
        string customerName "顧客名控え"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え(none時は空文字)"
        string estimateId FK "採用元見積ID(任意)"
        string invoiceId FK "確定請求ID(任意・旧移行分はLEGACY_MIGRATED)"
        array items "請求確定後不変の明細配列(lineId不変・taxRate含む)"
        object lineCosts "確定後も更新可: lineId->{costPrice,costStatus,updatedAt}"
        object lineReturns "確定後も更新可: lineId->{returnedQuantity,updatedAt}"
        object linePromotions "確定後も更新可: lineId->{promotedMaterialId,promotedAt}"
        number totalAmount "税抜合計"
        number taxAmount "消費税額(参考値・正本はinvoices)"
        number grandTotal "税込合計(参考値)"
        string note "備考"
        string deliveryTime "希望配送時間"
        string deliveryDestination "配送先指定"
        string orderingPerson "発注者"
        string customerOrderNumber "注文番号"
        string receivingPerson "受付担当"
        string issuerPerson "発行担当"
        string deliveryPerson "配送担当"
        string receiverPerson "受取担当"
        boolean isClosed "出庫確定フラグ(請求締めと分離)"
        boolean isReviewed "確認済(false明示保存)"
        boolean isHandled "欠品・処理済フラグ"
        boolean isFromReslip "欠品再作成由来フラグ"
        string source "core / link"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    ESTIMATES {
        string id PK "見積ID"
        string slipNumber "見積番号(counters採番・一意)"
        string date "見積日"
        string validUntil "有効期限"
        string customerId FK "顧客ID(必須・台帳登録先行)"
        string customerName "顧客名控え"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え"
        string status "pending / accepted / partial / converted / rejected"
        array convertedSlipIds "変換先伝票ID一覧(分納対応)"
        string receivingPerson "担当者"
        string note "備考"
        array items "明細配列(lineId・taxRate・convertedQuantity含む)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    PURCHASE_ORDERS {
        string id PK "発注ID"
        string orderNumber "発注番号(counters採番・一意)"
        string supplierName "仕入先名"
        string orderDate "発注日(JST)"
        string expectedDeliveryDate "希望納期(任意)"
        string status "draft / ordered / received / cancelled"
        string note "備考"
        array items "発注明細(lineId・materialId・taxRate・isAdHoc等)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    INVOICES {
        string id PK "請求ID: inv_{customerId}_{YYYYMMDD} (再発行は_r2,_r3...)"
        string invoiceNumber "確定請求番号(counters採番・全顧客一意・draft時はDRAFT-...)"
        string legacySlipNumber "旧INV-YYYYMM / INV-YYYYMMDD番号(移行データ保持用)"
        string issueDate "発行日(YYYY-MM-DD)"
        string customerId FK "顧客ID(必須・常に顧客一括単位)"
        string customerNameSnapshot "顧客名控え"
        string billingMonth "表示・集計用対象月(YYYY-MM・一意鍵にしない)"
        string periodStart "締め期間開始日(YYYY-MM-DD)"
        string periodEnd "締め期間終了日＝請求締日(YYYY-MM-DD・ID基準)"
        string status "draft / confirmed / cancelled"
        string previousInvoiceId FK "前回確定請求ID(任意)"
        string replacesInvoiceId FK "取消元請求ID(再発行時)"
        string replacedByInvoiceId FK "再発行先請求ID(取消時)"
        number previousBalance "前回御請求額(draft時のみ手修正可)"
        number paymentTotal "今回御入金額(実入金・draft時暫定手入力可)"
        number feeTotal "今回振込手数料控除額"
        number discountTotal "今回入金時値引き額"
        number carriedForward "繰越残高"
        number subtotalAmount "今回税抜売上合計"
        array taxBreakdown "税率別消費税[{rate,taxableAmount,taxAmount}]"
        number taxAmount "今回消費税合計(請求書が正本)"
        number currentCharge "今回御買上額(税込)"
        number totalBilled "今回御請求額"
        array slipIds "対象伝票ID一覧(遅着伝票含む)"
        array slipVersionSnapshots "確定前検証用[{slipId,version}]"
        array paymentIds "今回消込した入金ID一覧"
        array siteSummaries "現場別内訳スナップショット(御計算書用)"
        object companySnapshot "発行時点の自社情報・登録番号・口座・印影控え"
        number pageCount "控えサブコレクション総ページ数"
        number confirmedAt "確定日時"
        number cancelledAt "取消日時"
        string cancelReason "取消理由"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    INVOICE_PAGES {
        string id PK "ページ番号(0001..N・invoices/{id}/pagesサブコレクション)"
        number pageIndex "ページ順(1始まり)"
        string pageType "cover / site_cover / delivery / invoice"
        object payload "印刷用1ページスナップショット(原価・内部メモ除外)"
        number createdAt "作成日時"
    }

    INVOICE_LOCKS {
        string id PK "顧客ID(customerId・1顧客1札)"
        string latestConfirmedInvoiceId "最新確定請求ID(取消可否の唯一判定源)"
        string latestPeriodEnd "最新確定請求の終了日"
        array activePeriods "有効確定請求一覧[{invoiceId,periodStart,periodEnd}]"
        number version "楽観ロック番号"
        number updatedAt "更新日時"
    }

    PAYMENTS {
        string id PK "入金ID(新設・登録画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string invoiceId FK "確定請求時に紐付く請求ID(未消込はnull)"
        string paymentDate "入金日(YYYY-MM-DD)"
        number amount "実入金額"
        number transferFee "振込手数料(自社負担分・既定0)"
        number discountAmount "入金時値引き・端数調整(既定0)"
        number settledAmount "消込合計(amount+transferFee+discountAmount)"
        string method "振込 / 現金 / 手形 / 相殺 / その他"
        string note "備考"
        number version "楽観ロック番号"
        number createdAt "登録日時"
        number updatedAt "更新日時"
    }

    LEDGER {
        string id PK "記帳ID(新設・出力画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string invoiceId FK "関連請求ID(任意)"
        string paymentId FK "関連入金ID(任意)"
        string entryType "sales / receivable / payment / fee / discount"
        string entryDate "記帳日(YYYY-MM-DD)"
        number amount "金額"
        boolean costPendingBlocked "仕入値まちにより会計確定保留中"
        boolean exportedToJdl "JDL連携済フラグ"
        number createdAt "作成日時"
    }

    ROLES {
        string id PK "役割ID(admin / staff / link_pro / link_lite / pending)"
        string name "役割表示名"
        array permissions "許可操作一覧"
    }

    USERS {
        string uid PK "Firebase Auth UID"
        string email "メールアドレス"
        string displayName "表示名"
        string userType "internal / link (LinkUserManagement分離用)"
        string companyName "会社名(LINK用)"
        string phoneNumber "電話番号(LINK用)"
        string adminNote "管理メモ(平文PW禁止)"
        string roleId FK "役割ID(作成時はpending固定・変更はadmin限定)"
        string customerId FK "LINK顧客ID(任意・蓋中)"
        boolean isApproved "承認済(作成時はfalse固定・変更はadmin限定)"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    SETTINGS {
        string id PK "設定ID(単一ドキュメント: default等)"
        string companyName "自社名"
        string postalCode "郵便番号"
        string address "住所"
        string phone "電話番号"
        string fax "FAX番号"
        string email "代表メール"
        string invoiceNumber "適格請求書登録番号"
        string stampImageUrl "社印・印影画像URL(No.102)"
        array banks "振込先口座一覧(各要素にid付与・半角正規化)"
        array categories "資材分類一覧"
        array manufacturers "取扱メーカー一覧"
        number version "楽観ロック番号"
        number updatedAt "更新日時"
    }

    SETTINGS_PRIVATE {
        string id PK "admin専用機密設定(security)"
        string adminPasswordHash "管理者PWハッシュ(平文廃止・adminのみ閲覧可)"
        string securityQuestion "秘密の質問"
        string securityAnswerHash "秘密の答えハッシュ"
        number updatedAt "更新日時"
    }

    COUNTERS {
        string id PK "カウンタID(slip_YYYYMM / est_YYYYMM / po_YYYYMM / inv_YYYYMM)"
        number seq "最終採番番号(Transactionで加算)"
        number updatedAt "更新日時"
    }

    UNIQUE_LOCKS {
        string id PK "一意制約札: cust_{hash} / mat_{hash}"
        string entityType "customer / material"
        string entityId "紐づく顧客IDまたは資材ID"
        string normalizedKey "正規化キー文字列"
        number updatedAt "更新日時"
    }
```

---

## 3. コレクション一覧と現行からの変更点（全17コレクション＋1サブコレクション）

※現行状況の表記は 2026-12 実コード（`No.123`・`No.124` 反映後）および稼働中データ実測（仮納品書880〜883 / 出庫1,008 / 返品75 / 欠品11 / 表紙6〜7 / 控えチャンク群、顧客78、見積9、単価ルール9本すべて `fixed_price`）に基づく。

| # | コレクション | 区分 | 現行（2026-12実態） | 新設計（No.117第3版確定形） | 対応する問題番号 |
|---|---|---|---|---|---|
| 1 | `customers` | 改修 | `sites[]` を内包。締め日は `closingDay: 99`／空(11件)が混在。重複チェックなし。`(株)` 有無重複3組・テスト架空客混在 | `sites[]` 内包を廃止し `sites` へ分離。末締めは `isEndOfMonth: true, closingDay: null`（未登録も末締め扱い）。`normalizedName`＋`uniqueLocks` で重複登録を原子阻止。重複3組を `(株)` ありへ統合しテスト架空客は移行対象外。論理削除（`isArchived`/`mergedIntoId`）・`version` 追加 | No.3, No.6, No.49 |
| 2 | `sites` | 統合・刷新 | `customers.sites[]` と LINK 側 `sites` が分離。伝票保存（`SlipManager.tsx` L2361）・`runMigration`（`App.tsx` L71/949）・未使用コード（`PricingManager.tsx` L505）の3経路で自動追加され得る | 顧客にひも付く現場台帳へ1本化（`customerId` 必須）。**移行時は既存 `customers.sites[].id` をそのまま文書IDとして引継ぐ**。切替時に上記3経路の自動追加をすべて停止・削除し、登録ボタン／現場特値／現場別強調時のみ登録。未登録現場から登録現場へ格上げ時は過去伝票の `siteId` を一括張替え。`requireSeparateBilling` は一括請求内での御計算書別掲・強調印として使用 | No.4, No.80, No.111 |
| 3 | `materials` | 改修 | 通常資材のみ。調整品目の区別なし。同時編集後勝ち | `itemClass` (`normal` / `adjustment`)・`adjustmentType` を追加。価格改定・予告改定7欄・`notes`・`sourceUrl` を保持。論理削除（`isArchived`/`mergedIntoId`）・`version`（No.23）を追加。同一資材判定6項目（分類・品名・メーカー・型式・寸法・規格）＋`uniqueLocks` で重複阻止・取込上書き・旧価格退避 | No.12, No.20, No.22, No.23, No.27 |
| 4 | `pricingRules` | 改修 | 12/7整理により本番は固定単価（`fixed_price`）9本のみ残存。11/4（`da4e1b0`）以降は名前一致で上書きする作り（過去版由来・名称揺れで重複が起きていた）。`markup_on_cost` が型に残存 | 文書IDを **`rule_${customerId}_${siteId || 'ALL'}_${materialId}`** で一意化（`materialId` 必須・分類まるごと掛け率廃止）。`method` は `fixed_price` / `percent_of_list` / `profit_margin` の3種（`markup_on_cost` 廃止）。指定範囲の一括掛け率調整は画面側（No.42）から選択資材ごとの個別ルールを **20本単位バッチ** で一括 upsert する。`version` 追加 | No.2, No.5, No.35, No.42, No.58, No.120 |
| 5 | `slips` | 改修 | `type` は型で9種（`No.123` で `invoice_snapshot` 追加）・実データに `cover`（`periodStart`/`periodEnd`/`snapshotChunkIds` 等）と `invoice_snapshot` チャンクが混在。現場名欄は **`constructionName`**。行の日付が伝票日付と異なる仮納品書が33枚（月またぎは0枚）。`customerId` 空が2枚（仮1・出1）、`siteId` 空が69枚 | `type` は `outbound` / `provisional` / `return` / `reslip` の4種に整理し `cover` と `invoice_snapshot` を `invoices`＋`pages` へ移管。**1伝票＝1日付（`date`）＝1請求（`invoiceId`）** に統一。`constructionName` を `siteName` へ移行し、`siteMode` (`registered`/`free`/`none`) で「現場なし」を明示。**確定後に動く値（`lineCosts`・`lineReturns`・`linePromotions`）を `items[]` の外へ分離**して `firestore.rules` 保護を実現。既存番号は不変、`groupId` は返品除外・欠品出し直し継承、`version` 追加 | No.3, No.4, No.11, No.12, No.74/75/115, No.80, No.108, No.123, No.124 |
| 6 | `estimates` | 改修 | 現場名欄は **`constructionName`**。9件中4件は `customerId` 空。採用時に伝票保存より先に `converted` へ変化（`EstimateManager.tsx` L1150）し、2回目の採用を止める | `customerId` 必須化（台帳登録先行・決め5）、`constructionName` → `siteName`、`counters` 採番（`est_YYYYMM`）、行ごとの `convertedQuantity`・`taxRate` と状態 `'partial'`・`convertedSlipIds[]` で分納対応。採用時は **伝票保存と同一トランザクション／バッチ** で `estimateId` と見積 `status`・`convertedSlipIds`・`convertedQuantity` を同時更新 | No.3, No.12, No.99, No.116 |
| 7 | `purchaseOrders` | 改修 | 発注番号採番なし。同時編集保護なし。入荷と状態更新が別書込み | `orderNumber`（`counters` 採番）・`expectedDeliveryDate`・`version` 追加。明細に `lineId`・`taxRate`・`isAdHoc` 追加。入荷確定は在庫加算と `status='received'` 更新を単一トランザクションで原子実行（No.82） | No.82, No.88 |
| 8 | `invoices`＋`pages` | **新設** | なし（現行は `slips` 内の `cover`＋`invoice_snapshot` チャンクで `INV-YYYYMM` / `INV-YYYYMMDD` の2形式を運用中） | **顧客一括単位のみ**（現場別明細 `DET-` は一括請求内の明細・御計算書のまま＝決め2）。文書IDは **`inv_${customerId}_${YYYYMMDD}`**（`periodEnd` 基準・再発行は `_r2`, `_r3`...）。`billingMonth` は表示・集計専用（一意鍵にしない）。`draft` → `confirmed` → `cancelled` の3状態（決め1）。旧番号は `legacySlipNumber` に保存。自社情報・口座・印影を `companySnapshot` に固定。控えは **`invoices/{id}/pages/{0001..N}`** へ1ページ1文書（原価・内部メモ除外）で保存し `draft` の間のみ書込可。**請求発行画面は切替直後から開けておく** | No.51, No.59, No.118, No.123, No.124 |
| 9 | `invoiceLocks` | **新設（内部）** | なし | 1顧客1文書（`invoiceLocks/{customerId}`）。有効確定請求一覧 `activePeriods[]` と最新確定請求ID `latestConfirmedInvoiceId` を保持し、確定・取消と同一書込みで更新することで **同一期間の重複確定・期間重なり・過去月の取消（決め4）をトランザクション内で確実に阻止** | No.59, No.118, No.124 |
| 10 | `payments` | **新設** | なし（表紙に合計数値1つのみ） | 1件ずつの入金記録。`amount`・`transferFee`・`discountAmount`・`settledAmount` を分離保持。**請求確定時に未消込入金（`invoiceId == null && paymentDate <= periodEnd`）を `payments.invoiceId` へ紐づける方式**に統一（遅着入金も翌回で自動回収）。**入金登録画面は当面「蓋」** | No.59, No.118 |
| 11 | `ledger` | **新設** | なし | JDL会計月次連携用の売上・売掛・入金・手数料・値引き記帳テーブル。仕入値まちが残る伝票分は `costPendingBlocked: true` で会計確定を保留。**出力画面は当面「蓋」** | No.57, No.118 |
| 12 | `roles` | **新設** | なし（ログイン済み全員が全権限） | 役割定義（`admin` / `staff` / `link_pro` / `link_lite` / `pending`）と許可操作一覧 | No.8 |
| 13 | `users` | 改修 | LINK申請用の `companyName`・`phoneNumber`・`adminNote` 等あり。本人でも書換え可。社員文書なし | `userType` (`internal` / `link`) を追加し `LinkUserManagement.tsx` へ社員文書が混ざるのを防止。新規作成は本人のみかつ `roleId='pending', isApproved=false` に限定、`roleId`/`isApproved` の変更は **`admin` 限定**。ルール適用前に社員用 `users/{uid}` を先行作成 | No.8, No.65 |
| 14 | `settings` | 改修 | 会社情報・口座・分類・メーカーと平文 `adminPassword`/`securityQuestion`/`securityAnswer` が同居。未使用の `sealImage` が型に存在。`featureFlags` は `config/featureFlags.ts` 定数管理 | 公開可能な会社情報・`stampImageUrl`（`sealImage` 廃止）・口座（`id`付与・半角）・分類・メーカーを単一文書で保持（`version` 付き）。`featureFlags` は引き続き `config/featureFlags.ts` 管理（将来移行可）。機密欄は `settingsPrivate` へ分離 | No.1, No.102, No.103, No.106 |
| 15 | `settingsPrivate` | **新設** | なし（`settings` に平文同居） | **`admin` のみ読み書き可**。管理者PWハッシュ・秘密の質問/答えハッシュを隔離。同時に資材管理・金額表示の関所（`App.tsx` L510 / `SlipManager.tsx` L4115）と再設定画面を役割判定＋`settingsPrivate` へ置換 | No.8, No.61 |
| 16 | `counters` | **新設（内部）** | なし（日時＋乱数で衝突の恐れ） | `runTransaction` で伝票（`slip_YYYYMM`）・見積（`est_YYYYMM`）・発注（`po_YYYYMM`）・請求（`inv_YYYYMM`）の連番を原子採番 | No.11 |
| 17 | `uniqueLocks` | **新設（内部）** | なし | Web トランザクション内では `query()` が使えないため、顧客正規化名（`cust_{hash}`）と資材6項目キー（`mat_{hash}`）の重複登録をトランザクション内で原子阻止する一意制約札 | No.6, No.22 |

---

## 4. 伝票・見積・発注の明細行（`items[]`）と確定後可変マップ仕様

### 4-1. 明細配列 `items[]`（請求確定後は完全不変）

| フィールド | 型 | 必須 | 役割・ルール |
|---|---|---|---|
| `lineId` | `string` | 必須 | 明細行ごとの **不変の固有背番号**（UUID等）。伝票を修正しても既存行の `lineId` は絶対に変えない |
| `materialId` | `string \| null` | 条件付 | マスタ品は `materials.id` を必須連結。都度品・手打ち工事費/外注費等は `null` |
| `itemKind` | `'材料' \| '工事費' \| '外注費' \| 'その他'` | 必須 | 明細の種類（`No.12`） |
| `itemClass` | `'normal' \| 'adjustment'` | 必須 | 通常品目か調整品目かの区別。全画面（伝票・見積・発注・マスタ）でこの印に統一（品名の `【調整品目】` 文字列判定は廃止） |
| `adjustmentType` | `'discount' \| 'damage' \| 'other' \| null` | 調整時必須 | 調整品目の種別（値引き・破損代・その他調整）。マイナス金額を許可する行の判定に使用 |
| `isAdHoc` | `boolean` | 必須 | 都度品（取寄せ品）フラグ。`true` の場合はマスタ未登録でも保存可・在庫非連動 |
| `name` / `model` / `dimensions` / `size` / `manufacturer` / `unit` | `string` | 必須/任意 | 作成時点の表示スナップショット |
| `taxRate` | `10 \| 8 \| 0` | 必須 | **適用税率（%）**（既定 `10`）。請求書 `invoices.taxBreakdown` の算出元（`QA id=240` 9つ目） |
| `quantity` | `number` | 必須 | 受注数・数量（返品時はマイナス） |
| `deliveredQuantity` | `number` | 任意 | 実出庫数（欠品発生時の記録） |
| `convertedQuantity` | `number` | 見積時必須 | 見積明細の既採用数量（初期値 `0`、分納時にトランザクション加算）（`QA id=240` 9つ目） |
| `appliedPrice` | `number` | 必須 | 確定売価 |
| `priceLocked` | `boolean` | 必須 | 見積採用・手打ち単価の保護フラグ（`No.116`） |
| `initialCostPrice` | `number \| null` | 任意 | 作成時点の初期仕入値参考（正本は伝票の `lineCosts[lineId]`。見積・発注では `costPrice` を保持） |
| `allocations` | `Array<{ sourceSlipId: string; sourceLineId: string; quantity: number }>` | 返品時 | 返品行がどの納品伝票のどの明細行（`lineId`）から何個戻すかの割当配列。既存75枚の移行時は `historyKey` を保持し、推定割当は `allocationInferred: true`、推定不能は `legacyReturnUnlinked: true` で必須対象外 |
| `legacyItemDate` | `string` | 移行時任意 | 既存33枚の「明細日付 ≠ 伝票日付」を移行時に証跡退避する欄（運用上の基準日は常に `slip.date` に統一） |
| `slipItemNote` | `string` | 任意 | 行備考 |

### 4-2. 請求確定後も更新可能な伝票トップレベルマップ（`slips` のみ、`QA id=240` 1つ目）

請求確定後（`invoiceId != null`）に `items[]` を一切触らずに更新できるよう、以下の3マップを `slips` のトップレベルに持ち、キーは `items[].lineId` とします。

| トップレベル欄 | 構造 | 更新タイミング・ルール |
|---|---|---|
| `lineCosts` | `Record<lineId, { costPrice: number \| null; costStatus: 'pending' \| 'confirmed'; updatedAt: number }>` | 仕入値入力・確定時（請求確定後も後追い更新可）。通常品目で `costPrice` が空または `0`（0円確定の明示操作なし）の場合は `'pending'`、自社工事費等を0円確定または仕入値入力時は `'confirmed'`。調整品目は既定 `'confirmed'` |
| `lineReturns` | `Record<lineId, { returnedQuantity: number; updatedAt: number }>` | 納品行に対する返品累計数（初期値 `0`）。返品伝票の保存・修正・削除と **同一 `runTransaction`** で増減し、`returnedQuantity <= deliveredQuantity` を画面・トランザクション側で検証（請求確定後の返品・旧移行伝票 `LEGACY_MIGRATED` への返品もロックに当たらず実行可） |
| `linePromotions` | `Record<lineId, { promotedMaterialId: string; promotedAt: number }>` | 都度品（`isAdHoc: true`）を後からマスタ昇格させた時の昇格先 `materials.id` 記録。過去明細の品名・金額（`items[]`）は一切書き換えない |

---

## 5. 現行フィールドの「残す／移す／捨てる」対応表（`QA id=240` 6つ目反映）

| コレクション | 残す（そのまま／型整備） | 別場所へ移す／改名 | 捨てる（廃止） |
|---|---|---|---|
| `customers` | `id`, `name`, `email`, `closingDay`（1-28または`null`）, `updatedAt` | `sites[]` → `sites` コレクション（`id` 引継ぎ） | `closingDay: 99`（`isEndOfMonth` へ置換） |
| `sites`（LINK側既存） | `id`, `customerId`, `name`, `inviteCode`, `isClosed`, `notes`, `createdAt`, `updatedAt` | `customers.sites[]` と1本化して `sites` コレクションへ統合 | 二重管理されていた別系統の現場リスト |
| `materials` | `id`, `category`, `name`, `manufacturer`, `model`, `dimensions`, `size`, `unit`, `listPrice`, `sellingPrice`, `costPrice`, `quantity`, `location`, `notes`, `sourceUrl`, **価格改定・予告改定7欄**（`previousListPrice`, `previousCostPrice`, `priceUpdatedDate`, `scheduledListPrice`, `scheduledCostPrice`, `scheduledSellingPrice`, `scheduledPriceDate`）, `updatedAt` | — | 物理削除（`isArchived`/`mergedIntoId` へ置換） |
| `pricingRules` | `id`（決定論IDへ再採番）, `customerId`, `siteId`, `materialId`, `method`（3種）, `value`, `updatedAt` | — | `method: 'markup_on_cost'`、分類まるごと（`materialId` なし）ルール |
| `slips` | `id`, `groupId`, `slipNumber`, `type`（4種）, `date`, `orderDate`, `shippingDate`, `customerId`, `customerName`, `siteId`, `items[]`（内 `lineId`, `taxRate`, `orderDate`, `sourceSlipNo`, `slipItemNote` 等）, `totalAmount`, `taxAmount`（参考）, `grandTotal`（参考）, `note`, `deliveryTime`, `deliveryDestination`, `orderingPerson`, `customerOrderNumber`, `receivingPerson`, `issuerPerson`, `deliveryPerson`, `receiverPerson`, `isClosed`（出庫確定専用）, `isReviewed`, `isHandled`, `isFromReslip`, `source`, `createdAt`, `updatedAt` | **`constructionName` → `siteName`**（`siteMode` 追加）。`items[].costPrice` → `lineCosts[lineId]`。返品残・昇格先 → `lineReturns` / `linePromotions`。**`type: 'cover'`（`periodStart`, `periodEnd`, `previousBillingAmount`, `paymentReceived`, `carriedForwardAmount`, `siteSummaries`, 旧 `snapshotPages`, `snapshotVersion`, `snapshotChunkIds`, `snapshotPageCount`, `snapshotSavedAt`）および `type: 'invoice_snapshot'` チャンク群 → `invoices`＋`invoices/{id}/pages`** | `slips` 内の `type: 'cover'`・`type: 'invoice_snapshot'`、1文書内巨大 `snapshotPages`、明細ごとの別納品日（`items[].date` の `slip.date` との乖離） |
| `estimates` | `id`, `slipNumber`, `date`, `validUntil`, `customerId`, `customerName`, `siteId`, `status`（`partial` 追加）, `receivingPerson`, `note`, `items[]`（`lineId`・`taxRate`・`convertedQuantity` 追加）, `totalAmount`, `taxAmount`, `grandTotal`, `createdAt`, `updatedAt` | **`constructionName` → `siteName`**（`siteMode` 追加） | 乱数 `EST-` 採番（`counters` へ置換） |
| `purchaseOrders` | `id`, `supplierName`, `orderDate`, `expectedDeliveryDate`, `status`, `note`, `items[]`（`lineId`・`taxRate`・`isAdHoc` 追加）, `totalAmount`, `taxAmount`, `grandTotal`, `createdAt`, `updatedAt` | — | 番号なし発注（`orderNumber` 採番へ置換）、非原子入荷処理 |
| `settings` | `id`, `companyName`, `postalCode`, `address`, `phone`, `fax`, `email`, `invoiceNumber`, `banks[]`（`id` 付与・半角化）, `categories[]`, `manufacturers[]`, `updatedAt`（`featureFlags` は `config/featureFlags.ts` 定数を継続利用） | `adminPassword`, `securityQuestion`, `securityAnswer` → `settingsPrivate/security` | 未使用の `sealImage`（印影機能 `No.102` は `stampImageUrl` へ統一）、平文パスワードの `settings` 保持 |
| `users` | `uid`, `email`, `displayName`, `companyName`, `phoneNumber`, `adminNote`, `customerId`, `isApproved`, `createdAt`, `updatedAt` | `role` → `roleId`（`roles.id` 参照）、`userType` (`internal`/`link`) 追加 | 本人による `roleId`/`isApproved` 書換および自己 `admin` 作成 |

---

## 6. 業務ルール・整合性・権限制御の詳細仕様（`QA id=240・242・248` 反映）

### 6-1. 請求確定・取消・再発行・遅着伝票・入金（`QA id=240` 2つ目・`QA id=242` 決め1〜4・`QA id=248`）

1. **下書き（`draft`）と確定（`confirmed`）の流れ（田中さん決め1）**
   - **下書き（`draft`）**：何度でも再集計・印刷・修正できる。`previousBalance`（切替初回等の手調整）および `payments` 解放までの暫定手入力 `paymentTotal` を編集できるのは **`draft` の間だけ**。`draft` の間は伝票の `invoiceId` は `null` のままでロックせず、`invoices/{id}/pages` は書き直し可能。
   - **確定（`confirmed`：お客様へ送付する時）の書込み手順**：
     1. `draft` の対象伝票一覧と各伝票の現在 `version` を `slipVersionSnapshots` に記録し、`companySnapshot`（自社名・住所・登録番号・口座・印影）を確定。
     2. `invoices/{id}/pages/{0001..N}` へ1ページ1文書で全ページを書き込む（1リクエスト上限10MiBを余裕で下回るよう、100ページ／約2MB単位のバッチに分割。実環境Firestoreでの数百ページ一括書込み性能は `No.118`/切替前テストで実測確認する。`draft` を再集計してページ数が減った場合は余剰の旧ページ `pages/{N+1..}` も `draft` 中に削除する）。※**`pages` には `costPrice`・`costStatus`・`lineCosts`・内部メモを一切含めない**。
     3. **確定トランザクション／原子的コミット**：
        - 全対象伝票の現在 `version` が手順1の `slipVersionSnapshots` と完全一致することを検証（1件でも途中編集されていれば中断し、下書き再作成を促す）。
        - `counters/inv_YYYYMM` から全顧客一意の `invoiceNumber` を採番。
        - `invoiceLocks/{customerId}` を読み込み、既存 `activePeriods` と1日でも重なる期間が無いこと・同一 `periodEnd` の有効請求が無いことを検証したうえで、`latestConfirmedInvoiceId = invId`・`latestPeriodEnd = periodEnd`・`activePeriods` 追加を同一書込みで更新。
        - 全対象伝票へ `invoiceId = invId`（＋`version + 1`）を設定、未消込入金（`invoiceId == null && paymentDate <= periodEnd`）へ `payments.invoiceId = invId`（＋`version + 1`）を設定。
        - `invoices/{invId}` を `status = 'confirmed'`, `confirmedAt = now`, `version + 1` へ更新。
        - ※Firestore の単一トランザクション/バッチ上限は500書込み（稼働最大顧客で月73〜150伝票のため通常は単一トランザクション内に収まる。万一400伝票を超える大型月が発生した場合は `status = 'confirming'` ロック＋400件分割バッチ＋最終 `confirmed` 切替で安全に処理する）。
     4. **手順3が完全成功した後にのみ印刷を実行**。手順2または手順3で失敗・中断した場合は `status = 'draft'` のまま残り（伝票未ロック・`invoiceLocks` 未更新）、画面に明確なエラーを表示してやり直せる。
   - **確定後の保護**：`status === 'confirmed'` の間、`invoices/{id}` の請求金額欄と `invoices/{id}/pages/*` は `firestore.rules` で完全に書換禁止。

2. **一括請求（`INV-`）と現場別明細（`DET-`）の関係（田中さん決め2）**
   - 現場別明細（御計算書）は **別の `invoices` 文書にせず、一括請求書の中の明細・御計算書ページのまま** とする（前回御請求額・入金は持たない）。
   - すべての伝票が紐づく `slips.invoiceId` は顧客一括の `invoices.id` 1つのみとし、入金も顧客一括単位で1回だけ集計する（二重計上を構造的に防止）。
   - `sites.requireSeparateBilling` は、一括請求書の中で現場別計算書の別紙出力や一覧強調を行うための **表示・出力区分印** として使用する。

3. **決算など任意締日・同月複数回締め・文書ID・`billingMonth`（`No.124` / `QA id=248`）**
   - **`invoices` の文書IDは `inv_${customerId}_${YYYYMMDD}`（`periodEnd` 基準）** とし、取消後の再発行は `_r2`, `_r3`... を付与する。
   - **`billingMonth`（`YYYY-MM`、`periodEnd.slice(0, 7)`）は表示・集計用の補助欄**とし、一意キーには使わない。これにより、決算月の同月2回締め（例：`12/15締`＝`inv_cust_20261215` と `12/31締`＝`inv_cust_20261231`）や締め日後ろ倒し月でも文書IDが衝突しない。
   - 期間重複の禁止と同一期間の単一有効保証は、**`invoiceLocks/{customerId}` の `activePeriods[]` を確定・取消と同一書込みで更新する**ことで担保する。

4. **確定後に入ってきた遅着伝票・遅着入金の行き先（田中さん決め3）**
   - 請求書作成時の対象伝票の抽出条件は **`isBillingBase === true && invoiceId == null && slip.date <= periodEnd`** とする（`periodStart` による足切りをしない）。
   - これにより、出庫確定が遅れて確定済み期間の日付になった仮納品書や、締め後に登録された過去日付の返品も、**次の請求書へ漏れなく自動回収**される（`slip.date < periodStart` の遅着伝票が含まれる場合は下書き画面に分かりやすく明示）。
   - 入金も同様に **`payments.invoiceId == null && paymentDate <= periodEnd`** を確定時に `payments.invoiceId = invId` へ一括紐付けする方式に統一する（遅着入金も翌回で自動回収され、二重カウント・抜け漏れがゼロ）。

5. **取消・再発行の制限（田中さん決め4）**
   - 確定済み請求の取消・再発行は、**`invoiceLocks/{customerId}.latestConfirmedInvoiceId` と一致する「その顧客の最新の請求書」のみ** 許可する。
   - すでに次の請求書が確定している過去月の修正は、過去請求を取り消さず **調整品目（`itemClass: 'adjustment'`）の伝票を次の請求書へ入れて精算** する（`previousBalance` 連鎖の破綻を防止）。
   - 取消時は1回の原子的書込みで ① `invoices/{invId}` を `status: 'cancelled'`・`cancelledAt`・`cancelReason` へ更新、② `invoiceLocks/{customerId}` から当該請求を除去し `latestConfirmedInvoiceId` を1つ前の有効請求へ戻す、③ 紐づく `slips` の `invoiceId` を `null` へ戻す（`firestore.rules` の `getAfter` で同時 `cancelled` を検証）、④ 紐づく `payments` の `invoiceId` を `null` へ戻す。再発行時は新文書（`_r2`）を作成し `replacesInvoiceId` / `replacedByInvoiceId` で相互連結する。

6. **切替後の初回請求・0円月・消費税正本**
   - 切替前の過去伝票は全件「請求済み・仕入値確定済み」とみなす（田中さん決め6）。切替後の最初の請求書は `previousInvoiceId: null`、開始日は顧客の通常締めサイクル（または指定日）、**`previousBalance` のみ `draft` 画面で手入力**し、2回目以降は `previousInvoiceId` から自動連鎖する。売上0円月でも繰越残高・入金があれば発行可。
   - 消費税の正本は `invoices` とし、`items[].taxRate` ごとに税抜合計へ1回だけ四捨五入した内訳を `taxBreakdown` に保持する。

---

### 6-2. 請求確定後の伝票保護と `firestore.rules` 設計（`QA id=240` 1つ目・4つ目・5つ目）

1. **確定済み伝票（`resource.data.get('invoiceId', null) != null`）の編集可否一覧**

   | 区分 | フィールド／操作 | 確定後の可否 | 理由・条件 |
   |---|---|---|---|
   | **更新禁止（不変）** | `items[]`, `totalAmount`, `taxAmount`, `grandTotal`, `date`, `customerId`, `siteId`, `siteMode`, `type`, `isBillingBase`, `groupId`, `slipNumber`, 伝票の物理削除(`delete`) | **全面禁止** | 請求金額・請求対象月・対象顧客の改ざん防止（`date` 変更は請求月ズレの原因になるため禁止） |
   | **更新許可（通常後追い）** | `lineCosts`, `lineReturns`, `linePromotions`, `customerOrderNumber`, `orderingPerson`, `receivingPerson`, `issuerPerson`, `deliveryPerson`, `receiverPerson`, `isReviewed`, `note`, `version`, `updatedAt` | **許可**（`invoiceId` 不変・`version == old + 1` 必須） | 確定後の仕入値入力・返品累計加算・都度品昇格・確認印・注文番号/押印担当名の補完を止めないため |
   | **更新許可（請求取消時のみ）** | `invoiceId`（`null` へ戻す）, `version`, `updatedAt` のみ | **条件付許可** | 同一バッチ/トランザクション内で `getAfter(/invoices/$(resource.data.invoiceId)).data.status == 'cancelled'` が成立する時のみ許可（`invoiceId == 'LEGACY_MIGRATED'` は対応する `invoices` 文書が無いため自動的に取消不可・通常後追い欄のみ許可） |
   | **更新許可（未登録現場の格上げ時のみ）** | `siteId`（`null → 登録済sites.id`）, `siteMode`（`'free' → 'registered'`）, `version`, `updatedAt` のみ | **条件付許可** | `resource.data.get('siteId', null) == null && resource.data.siteMode == 'free'` かつ `siteName`・金額・`items`・`date` が完全不変の時のみ許可（請求金額に影響させず過去伝票の現場IDを連結可能にする） |

   - ※ルールにより拒否された場合（確定済み伝票の削除・金額編集等）は、必ず画面へ分かりやすいエラー通知を表示する（`.catch(console.error)` での握りつぶし厳禁）。
   - ※**配列内部の業務ルール**（`items[].materialId` の存在・マイナス金額は `itemClass === 'adjustment'` のみ・`lineReturns[lineId].returnedQuantity <= deliveredQuantity`・`lineId` の不変性）は Firestore Rules の制約上検査できないため、**`firebaseService.ts` のトランザクション／保存ロジック側で強制**する。

2. **楽観ロック（`version`）の厳密ルール（`QA id=240` 4つ目）**
   - 対象：`customers`, `sites`, `materials`, `pricingRules`, `slips`, `estimates`, `purchaseOrders`, `invoices`, `invoiceLocks`, `payments`, `settings`
   - Rules 式：`request.resource.data.version == resource.data.get('version', 0) + 1`（初回移行前の `version` 未設定文書は `0 → 1` を許可）。
   - **クライアント実装原則**：**`increment(1)` の使用を禁止**（現在値を読まずに通ってしまうため）。必ず「画面を開いた時に読み込んだ `version + 1`」を明示送信して同時編集を検知する（在庫加算など積算専用の将来機能のみ `increment()` 可）。
   - **連続入力欄の衝突回避**：押印担当名や `draft` 請求書の前回額・入金額など、1文字打つたびに `onChange` で保存する現行方式は自分の書込み同士で `version` 衝突を起こすため、**`onBlur` 保存または 500ms デバウンス＋直列キュー（直前コミット完了後の最新 `version` を使用）** へ改める。

3. **役割 × コレクション別の `firestore.rules` 権限一覧（`QA id=240` 5つ目）**

   ※サブコレクション `invoices/{id}/pages/{pageId}` は親の規則を引き継がないため明示定義し、未定義パスはすべて `allow read, write: if false;` で拒否する。

   | コレクション / パス | `admin` | `staff` | `link_pro` / `link_lite`（蓋中） | `pending` / 未認証 |
   |---|---|---|---|---|
   | `customers` / `sites` | 読・書（物理削除不可・`version+1`） | 読・書（物理削除不可・`version+1`） | 自顧客・自現場のみ読 | 拒否 |
   | `materials` | 読・書（物理削除不可・`version+1`） | 読のみ（在庫/価格変更は `admin`、将来権限設定可） | 読のみ（原価系は画面非表示・将来分離） | 拒否 |
   | `pricingRules` | 読・書（`version+1`） | 読のみ | 自顧客分のみ読 | 拒否 |
   | `slips` | 読・書（確定後ロック・`version+1`） | 読・書（確定後ロック・`version+1`） | 自顧客の `source=='link'` 作成・閲覧のみ（切替前にLINK側書込み互換を確認） | 拒否 |
   | `estimates` / `purchaseOrders` | 読・書（`version+1`） | 読・書（`version+1`） | 拒否 | 拒否 |
   | `invoices` | 読・書（`draft`書換可、`confirmed`は取消のみ、`version+1`） | 読・書（同左） | 拒否 | 拒否 |
   | `invoices/{id}/pages/{pageId}` | 読・書（親 `invoices/{id}.status == 'draft'` の間のみ書込可・確定後は読のみ） | 同左 | 拒否 | 拒否 |
   | `invoiceLocks` / `counters` / `uniqueLocks` | 読・書（トランザクション経由） | 読・書（トランザクション経由） | 拒否 | 拒否 |
   | `payments` / `ledger` | 読・書（`version+1`） | 読・書（`payments`）・読（`ledger`） | 拒否 | 拒否 |
   | `roles` | 読・書 | 読のみ | 読のみ | 拒否 |
   | `users/{uid}` | 全件読・書（`roleId`/`isApproved` 変更可） | 本人分のみ読（`roleId`/`isApproved` 変更不可） | 本人分のみ読・自己作成は **`uid==auth.uid && roleId=='pending' && isApproved==false && userType=='link'`** のみ許可 | 自己作成のみ同左条件で許可（未認証は拒否） |
   | `settings` | 読・書（`version+1`） | 読のみ | 読のみ（会社情報） | 拒否 |
   | `settingsPrivate` | **読・書（`admin` 限定）** | **拒否** | **拒否** | **拒否** |

4. **セキュリティ運用上の重要手当て（`QA id=240` 5つ目）**
   - **社員 `users/{uid}` の先行作成と `LinkUserManagement.tsx` の保護**：ルール適用前に社員の `users/{uid}`（`userType: 'internal'`, `roleId: 'admin'|'staff'`, `isApproved: true`）を先行作成する。同時に `LinkUserManagement.tsx` の一覧・承認・削除対象を **`userType === 'link'`（かつ `roleId` が `admin`/`staff` 以外）** に限定し、社員アカウントの誤操作・誤削除を防止する。
   - **関所とパスワード管理の置換**：`settingsPrivate/security` 移行と **同一の工事** で、資材管理・履歴合計表示のパスワード関所（`App.tsx` L510 / `SlipManager.tsx` L4115 のコード直書き既定番号 `'0000'` 含む）を **`currentUser` の `roleId === 'admin'` 判定** へ置換し、`SettingsManager.tsx` の秘密の質問・PW再設定も `settingsPrivate/security` 参照へ切り替える。
   - **クロスドキュメント `exists()`/`get()` 20件上限の遵守**：Firestore Rules の1書込みあたり別文書参照上限は20件のため、一括単価設定（`No.42`）の upsert バッチは **1コミットあたり最大15〜20資材** へ分割する。
   - **COREXIA LINK 互換確認**：新規 `firestore.rules` 適用前に、LINK アプリからの `slips` 作成が必須欄・`version`・`lineId` を満たしているか（または LINK 用 `create` 条件と整合しているか）を必ず検証する。

---

### 6-3. 単価ルール・仕入値まち・採番・見積・統合（`QA id=240` 6・7・9つ目反映）

1. **単価ルール（`No.2・5・35・42・58・120`）**
   - 一意ID：`rule_${customerId}_${siteId || 'ALL'}_${materialId}`（`materialId` 必須、分類まるごと掛け率廃止）。
   - 適用順：**① 現場別（`siteId` 一致） ＞ ② 顧客共通（`siteId: null`） ＞ ③ 資材標準売価（`materials.sellingPrice`）**。
   - 計算式と上下限：
     - `fixed_price`：`value > 0`
     - `percent_of_list`：`0 < value <= 200`、`Math.round(listPrice * value / 100)`
     - `profit_margin`：**`0 < value <= 95`、`costPrice > 0`、`Math.round(costPrice / (1 - value / 100))`**
   - 指定範囲一括設定（白継手等）：画面で選択した各資材の個別ルールを **15〜20件ずつのバッチ** で一括 upsert する。
   - 統合時のルール再構築：顧客・現場・資材を統合する際、移行先キー `rule_${targetCustomerId}_${targetSiteId || 'ALL'}_${targetMaterialId}` で衝突がある場合は一覧表示して人が採用側を選択し、旧ID文書を削除・新ID文書を作成する。
   - 整理記録（2026-12-07 田中さん実行済）：旧不整合3,749本＋定価掛け率161本は控え保存のうえ整理済み。現行本番は固定単価（`fixed_price`）9本のみ残存。

2. **仕入値まち（`No.12・28・56・57`｜2026-12-11 田中さん決定＋初版規定復元）**
   - **発生条件**：`itemClass === 'normal'` かつ `costPrice` が空または `0`（0円確定操作が未実施）の場合、`lineCosts[lineId].costStatus = 'pending'`（調整品目は既定 `'confirmed'`、自社工事費等は明示操作で `costPrice: 0, costStatus: 'confirmed'` にできる）。
   - **警告締切**：**仕入先締日20日 → 翌月10日、または売り先締日のいずれか早い方** を基準に「仕入値まち一覧（`No.28`）」で警告表示（発注は止めない）。
   - **止める先**：お客様への請求書発行（`invoices` 確定）は止めない。止めるのは **① 粗利の確定集計** と **② JDL会計連携（`ledger` 出力）** のみ（管理者による強制解除オプションを用意）。請求確定後も `lineCosts` マップ経由で仕入値を後追い確定できる。

3. **1伝票＝1日付・見積分納・現場台帳・採番（`No.4・11・80・108`）**
   - **1伝票＝1日付（`QA id=240` 9つ目統一）**：新規伝票の納品日・返品日は常に親の **`slip.date` 1つに統一**し、明細ごとに別日付を持たせない（納品日を変える時は別伝票で入力する現場運用に完全一致）。
   - **採番（`counters`）の一意性範囲（既存伝票番号は不変）**：
     | 対象 | カウンタID | 一意の範囲 | 備考 |
     |---|---|---|---|
     | 伝票番号（`slips.slipNumber`） | `slip_YYYYMM` | **受注（`groupId`）ごとに一意** | 既存番号は変更しない。出庫→仮納品書は同一番号引継、欠品再伝票は末尾 `-RES`、返品は新規番号・`groupId` 対象外 |
     | 見積番号（`estimates.slipNumber`） | `est_YYYYMM` | 全見積で一意 | 乱数 `EST-` 廃止 |
     | 発注番号（`purchaseOrders.orderNumber`） | `po_YYYYMM` | 全発注で一意 | — |
     | 請求番号（`invoices.invoiceNumber`） | `inv_YYYYMM` | 全請求で一意 | 旧番号は `legacySlipNumber` に保存 |
   - **見積採用と分納**：伝票保存と同一トランザクション／バッチで伝票に `estimateId` を設定し、見積の `items[].convertedQuantity` を加算・`convertedSlipIds` へ追記。残数ありなら `status = 'partial'`（追加採用可）、全行消化なら `status = 'converted'`（以降の採用を停止）。
   - **現場の格上げと「現場なし」（`No.4・80`）**：未登録現場（`siteMode: 'free'`）を登録現場へ格上げする際は、同一 `customerId`・正規化 `siteName` 一致の過去伝票（未請求分および許可範囲、移行時含む）の `siteId` を一括張替えする。現場空欄の伝票は `'一般・共通'` へ自動置換せず、`siteMode: 'none', siteId: null, siteName: ''` で「現場なし」として保持する。
   - **資材取込（背骨C）**：`id` または **同一資材判定6項目（分類・品名・メーカー・型式・寸法・規格）** 一致で価格欄のみ上書きし、旧価格を `previousListPrice`/`previousCostPrice` へ退避。不一致は `uniqueLocks` 経由で新規追加。

---

## 7. 実装順序と稼働中データ移行（`No.118`・`No.119`｜`QA id=240` 3・4・7・8つ目反映）

### 7-1. 工事の厳密な順番（`firestore.rules` 適用で既存画面を止めないため）

1. **フェーズ0：設計図の確定（今ここ：`No.117` 改訂第3版）**
   - 会社リポ（`daiei-kanki`）へプッシュし、シロの最終精査を受ける（合格後に `dj_overview` へ反映）。
2. **フェーズ1：新テーブルの器と型・共通サービス作成（`No.118`）**
   - `types.ts`・`services/firebaseService.ts` に `invoices`・`pages`・`invoiceLocks`・`payments`・`ledger`・`roles`・`settingsPrivate`・`counters`・`uniqueLocks` の型と読み書きトランザクション関数を作成。
3. **フェーズ2：全画面の書き手を新構造・`version` 送信へ切替（`No.2・3・4・6・11・12・58・80・108` 等）**
   - **すべての書き手**（伝票保存・連動更新・出庫確定・返品・請求発行画面の `invoices`＋`pages` 化・見積採用・発注入荷・資材・顧客・現場・単価ルール・設定・`LinkUserManagement` 社員除外・関所の `roleId` 化・現場自動追加3経路の撤去）を、`version: loadedVersion + 1` と新フィールド出力へ完全に切り替える。
   - ※このフェーズまでは `firestore.rules` の厳格版はまだ本番へ適用しない（Hosting のみデプロイ）。
4. **フェーズ3：社員 `users/{uid}` 先行作成 ＋ データ移行・通し稽古（`No.119`）**
   - 稼働中データの写しを使い、下記 7-2 の移行スクリプトと件数・金額・単価・返品残数の完全突き合わせ、および COREXIA LINK の書込み互換テストを実施する。
5. **フェーズ4：本番移行 ＋ `firestore.rules` 切替**
   - 社員の `users/{uid}`（`userType: 'internal'`）を先行作成 → 本番データ移行＆突き合わせ確認 → 社長承認後に新アプリ＋新 `firestore.rules` を公開。

### 7-2. `No.119` 稼働中データ移行の具体仕様（2026-12実測数に基づく）

| 対象 | 稼働中データの現状 | 移行ルール |
|---|---|---|
| **顧客重複3組・テスト架空客** | `(株)` 有無重複3組（`道東電機（株）`・`（株）小澤建設`・`（株）上光工務店`）、テスト架空客（`まるばつ設備`・`●✖️設備`・`（要確認）` 等）とテスト伝票 | 重複3組は「`（株）` あり」の1件へ統合（伝票・見積・単価ルールの `customerId` 張替え＋締め日統一）。テスト架空客と紐づくテスト伝票は移行対象外（削除）。全有効顧客に対し `uniqueLocks/cust_{hash}` を生成 |
| **`customerId` 空の伝票・見積**（決め5） | 仮納品書1枚・出庫1枚・見積4件（9件中）で `customerId` 空 | 正規化 `customerName` で既存 `customers` へ自動照合。一致しない場合はテスト架空客を除き **田中さん確認のうえ `customers` へ先に台帳登録** してから `customerId` を付与 |
| **現場台帳と `siteId` 空の伝票** | 既存 `customers.sites[]`＋LINK `sites`。`siteId` 空の伝票69枚（仮29・出38・返2）。現場空欄は `'一般・共通'` 表示 | 既存 `customers.sites[]` は **`id` をそのまま `sites` の文書IDへ引継ぎ**。`constructionName` → `siteName` へ移行し、同顧客の登録現場名と一致すれば `siteId` 連結・`siteMode: 'registered'`、非登録の現場名があれば `siteMode: 'free'`、空欄/`'一般・共通'`/`'現場なし'` は `siteMode: 'none', siteId: null, siteName: ''`。同時に現場自動追加3経路（`SlipManager.tsx` L2361 / `App.tsx` L71・949 / `PricingManager.tsx` L505）を撤去 |
| **明細 `items[].id`・`itemClass`・`taxRate`・日付** | `items[].id` に資材IDと自由入力乱数が混在。仮納品書4,092行中 `costPrice===0` が484行・欄なし44行。伝票日付≠明細日付が33枚（月またぎ0枚） | `items[].id` が `materials` に存在すれば `materialId = id, isAdHoc = false`、存在しなければ `materialId = null, isAdHoc = true` とし、全行へ新規 UUID の `lineId` と `taxRate: 10` を付与。`itemClass` は伝票の `【調整品目】`／見積の `isAdjustment` 等から `'adjustment'` 判定。日付不一致33枚は `legacyItemDate` へ証跡退避しつつ `slip.date` に統一 |
| **切替前伝票の請求済・原価確定みなし**（決め6） | 約2,000枚の既存伝票 | 田中さん決め6に従い、切替前の全確定伝票へ **`invoiceId: 'LEGACY_MIGRATED'`** および **`lineCosts[lineId] = { costPrice: item.costPrice ?? 0, costStatus: 'confirmed' }`** を一括設定（過去の伝票が初回請求へ混入したり会計が止まったりしないようにする）。`lineReturns` は確定後許可欄のため、過去月への返品も問題なく動作 |
| **既存返品75枚の `lineReturns` 後埋め** | 返品75枚（マイナス数量保持。うち9枚は請求月の異なる納品行を束ねている） | 各返品行の `historyKey`・`sourceSlipNos`・仕様/単価から納品行を時系列照合して `allocations[]` を生成（推定は `allocationInferred: true`、不能は `legacyReturnUnlinked: true`）し、**対象納品伝票の `lineReturns[sourceLineId].returnedQuantity` へ `Math.abs(qty)` を合算後埋め**（移行後の二重返品を防止）。9枚の月またぎ返品は `LEGACY_MIGRATED` としてそのまま保持 |
| **既存請求書表紙・`No.123` 分割控え・`No.124` 2形式番号** | `slips` 内の `type='cover'`（旧 `snapshotPages` 形式および `No.123` の `snapshotVersion: 2`＋`snapshotChunkIds`＋`type='invoice_snapshot'` チャンク群、`INV-YYYYMM` と `INV-YYYYMMDD` の2形式、旧表紙は `id` 非定型あり） | 表紙は文書IDではなく中身（顧客・`slipNumber`・`constructionName==='全現場一括集計'`）で特定。`periodStart`/`periodEnd`（無ければ `orderDate`/`date`）から新ID `inv_${customerId}_${YYYYMMDD}` を採番し、旧番号を `legacySlipNumber` へ保存。控えは新形式なら `snapshotChunkIds` 順にチャンクを結合し `snapshotPageCount`・`snapshotSavedAt` 照合、旧形式なら表紙内 `snapshotPages` を取得し、原価・内部メモを除外して `invoices/{id}/pages/{0001..N}` へ書込み。**ページ数・金額照合の完了後にのみ旧 `cover` と `invoice_snapshot` を削除**。通常伝票の件数突き合わせからは `cover` と `invoice_snapshot` を明示除外 |
| **単価ルール・設定・資材ロック** | 本番単価ルール9本（すべて `fixed_price`）。`settings` に平文PW同居 | 単価ルール9本を決定論ID `rule_${customerId}_${siteId || 'ALL'}_${materialId}` へ再配置。`settings` の機密3欄をハッシュ化して `settingsPrivate/security` へ移管し元欄を削除。全有効資材に対し `uniqueLocks/mat_{hash}` を生成 |
