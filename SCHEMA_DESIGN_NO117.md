# COREXIA テーブル設計図（No.117 改訂第2版）

本設計図は、2026-07-27 決定の業務前提・シロ作成の7月ER図案（`QA id=120`）・2026-12-07 田中さん確認事項に加え、**2026-12-10 シロ精査指摘（`QA id=233` 全21項目）** と **2026-12-11 田中さん追加決定4点** をすべて反映した **No.117（土台の設計図）改訂第2版** です。
土台の作り変え（`No.2・3・4・6・8・11・12・58・80・108・118・119`）はすべてこの設計図に揃えて実施します。

---

## 1. 設計の基本原則（合言葉）

1. **名前（文字）ではなく背番号（ID）で繋ぐ**
   - 顧客・現場・資材・単価ルール・伝票・見積・請求・入金の紐付けはすべて ID 参照を正本とする。
   - 印刷・履歴閲覧時のスナップショット表示名（`customerName`・`siteName`・明細 `name` 等）は「表示の控え」として持つが、照合・集計の鍵には使わない（未登録現場の自由入力文字のみ例外として検索・集計対象に含める）。
2. **Firestore に適した構造・1MiB 上限の遵守・整合性**
   - 伝票・見積・発注の明細は親ドキュメント内の `items[]` 配列として保持し、**明細1行ごとに固有の背番号 `lineId`（UUID等）** を持たせる（2026-12-10 実測で伝票最大211行＝約179KB／上限1MiBの17%で余裕あり）。
   - 一方、**請求書の印刷控えは1文書に詰め込まない**（2026-12-10 実測で現行 `cover.snapshotPages` が約1,039KB／上限99%に到達）。新設計では **`invoices/{invoiceId}/pages/{pageIndex}` サブコレクション** へ1ページ＝1文書で分割保存し、1MiB 上限に絶対に当たらない構造とする。
   - Firestore には外部キー制約がないため、実在チェック・一意制約・確定ロック・楽観ロック（`version`）・権限制御を **サービス層（`firebaseService.ts` の `runTransaction` / `writeBatch`）＋ `firestore.rules`** の両面で担保する。
3. **本稼働を守りながら作業場で作る（プッシュ運用）**
   - テーブル構造を変える工事のコミットは **会社リポジトリ（`daiei-kanki`）のみ** へプッシュする。
   - 毎日使っている田中さん側（`megatanakan-blip`）へ入れるのは、緊急時またはシロが質問箱で明示依頼した時のみとする（`QA id=210・212・233`）。
   - 稼働中データの移行と切替は、全対象番号のクリア後に **No.119（移行段取り・通し稽古・件数/金額突き合わせ）** を経て実施する。

---

## 2. 全体関係図（ER図）

※外部キーが任意（`null` 許容）の関係はすべて親側を `|o` で表記（`QA id=233 (21)` 対応）。

```mermaid
erDiagram
    CUSTOMERS ||--o{ SITES : "登録現場を持つ"
    CUSTOMERS ||--o{ PRICING_RULES : "顧客別単価"
    CUSTOMERS ||--o{ SLIPS : "取引伝票"
    CUSTOMERS ||--o{ ESTIMATES : "見積書"
    CUSTOMERS ||--o{ INVOICES : "月次請求"
    CUSTOMERS ||--o{ PAYMENTS : "入金記録"
    CUSTOMERS ||--o{ LEDGER : "売掛記帳"

    SITES |o--o{ PRICING_RULES : "現場別特値(任意)"
    SITES |o--o{ SLIPS : "登録現場(任意)"
    SITES |o--o{ ESTIMATES : "登録現場(任意)"
    SITES |o--o{ INVOICES : "現場別請求(任意)"

    MATERIALS ||--o{ PRICING_RULES : "対象資材(必須)"
    MATERIALS |o--o{ SLIPS : "明細行items[].materialId(都度品null可)"
    MATERIALS |o--o{ ESTIMATES : "明細行items[].materialId(手入力null可)"
    MATERIALS |o--o{ PURCHASE_ORDERS : "明細行items[].materialId(都度品null可)"

    ESTIMATES |o--o{ SLIPS : "採用で伝票化・分納可(estimateId)"
    INVOICES |o--o{ SLIPS : "確定請求に束ねる(invoiceId)"
    INVOICES ||--o{ INVOICE_PAGES : "控えサブコレクション(pages)"
    INVOICES |o--o{ PAYMENTS : "入金消込(invoiceId任意)"
    INVOICES |o--o{ LEDGER : "売掛台帳連携(invoiceId任意)"
    PAYMENTS |o--o{ LEDGER : "入金記帳(paymentId任意)"

    ROLES ||--o{ USERS : "役割権限(roleId)"

    CUSTOMERS {
        string id PK "顧客ID"
        string name "顧客名(重複登録不可)"
        string normalizedName "正規化名(法人格除外・重複検出用)"
        number closingDay "締め日(1-28 / 末締めはnull)"
        boolean isEndOfMonth "末日締めフラグ(未登録もtrue)"
        string email "請求書送付メール"
        boolean isArchived "論理削除フラグ(物理削除禁止)"
        string mergedIntoId "統合先顧客ID(任意)"
        number version "楽観ロック番号(必須加算)"
        number updatedAt "更新日時"
    }

    SITES {
        string id PK "現場ID(移行時はcustomers.sites[].idを引継)"
        string customerId FK "顧客ID(必須)"
        string name "現場名"
        string periodLabel "着工時期等(同名別時期の区別)"
        boolean requireSpecialPricing "特別単価対象"
        boolean requireSeparateBilling "現場別請求対象"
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
        number previousListPrice "旧定価(価格改定時退避)"
        number previousCostPrice "旧仕入値(価格改定時退避)"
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
        string slipNumber "伝票番号(counters採番・受注ごと一意)"
        string type "outbound / provisional / return / reslip"
        boolean isBillingBase "請求集計対象(provisional/returnのみtrue)"
        string date "出庫日・納品日(1伝票1納品日)"
        string orderDate "受注日"
        string shippingDate "出庫希望日(任意)"
        string customerId FK "顧客ID(必須)"
        string customerName "顧客名控え"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え(free時は検索集計対象)"
        string estimateId FK "採用元見積ID(任意)"
        string invoiceId FK "確定請求ID(任意・確定ロック鍵)"
        array items "明細配列(lineId・materialId・costStatus等)"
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
        string customerId FK "顧客ID(必須)"
        string customerName "顧客名控え"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え"
        string status "pending / accepted / rejected / converted"
        array convertedSlipIds "変換先伝票ID一覧(分納対応)"
        string receivingPerson "担当者"
        string note "備考"
        array items "明細配列(lineId・materialId・costStatus等)"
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
        array items "発注明細(lineId・materialId・isAdHoc等)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    INVOICES {
        string id PK "請求ID: inv_{customerId}_{YYYY-MM}_{siteId|ALL}"
        string invoiceNumber "請求書番号(counters採番・全顧客一意)"
        string issueDate "発行日(YYYY-MM-DD)"
        string customerId FK "顧客ID(必須)"
        string customerNameSnapshot "顧客名控え"
        string siteId FK "現場別請求時の現場ID(全現場はnull)"
        string siteNameSnapshot "現場名控え(全現場はnull)"
        string billingMonth "請求対象月(YYYY-MM)"
        string periodStart "締め期間開始日(前回確定翌日から)"
        string periodEnd "締め期間終了日"
        string status "draft / confirmed / cancelled"
        string previousInvoiceId FK "前回確定請求ID(任意)"
        string replacesInvoiceId FK "取消元請求ID(再発行時)"
        string replacedByInvoiceId FK "再発行先請求ID(取消時)"
        number previousBalance "前回御請求額"
        number paymentTotal "今回御入金額(実入金)"
        number feeTotal "今回振込手数料控除額"
        number discountTotal "今回入金時値引き額"
        number carriedForward "繰越残高"
        number subtotalAmount "今回税抜売上合計"
        array taxBreakdown "税率別消費税[{rate,taxableAmount,taxAmount}]"
        number taxAmount "今回消費税合計(請求書が正本)"
        number currentCharge "今回御買上額(税込)"
        number totalBilled "今回御請求額"
        array slipIds "対象伝票ID一覧"
        array siteSummaries "現場別内訳スナップショット"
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
        object payload "印刷用1ページスナップショット(1文書あたり数KB)"
        number createdAt "作成日時"
    }

    PAYMENTS {
        string id PK "入金ID(新設・登録画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string invoiceId FK "消込対象請求ID(任意)"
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
        string companyName "会社名(LINK用)"
        string phoneNumber "電話番号(LINK用)"
        string adminNote "管理メモ(平文PW禁止)"
        string roleId FK "役割ID(adminのみ書換可)"
        string customerId FK "LINK顧客ID(任意・蓋中)"
        boolean isApproved "承認済(adminのみ書換可)"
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
        object featureFlags "機能の蓋開閉設定"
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
```

---

## 3. コレクション一覧と現行からの変更点（全15コレクション＋1サブコレクション）

※現行状況の表記は 2026-12-10 実コードおよび稼働中データ実測（伝票1,980枚：provisional 880 / outbound 1,008 / return 75 / reslip 11 / cover 6、顧客78）に基づく（`QA id=233 (10)` 対応）。

| # | コレクション | 区分 | 現行（2026-12実態） | 新設計（No.117確定形） | 対応する問題番号 |
|---|---|---|---|---|---|
| 1 | `customers` | 改修 | `sites[]` を内包。締め日は `closingDay: 99`／空(11件)が混在。重複チェックなし。`(株)` 有無重複3組・テスト架空客混在 | `sites[]` 内包を廃止し `sites` へ分離。末締めは `isEndOfMonth: true, closingDay: null`（未登録も末締め扱い）。`normalizedName` で重複登録阻止。論理削除（`isArchived`/`mergedIntoId`）・`version` 追加。重複3組統合・テスト架空客は移行対象外 | No.3, No.6, No.49 |
| 2 | `sites` | 統合・刷新 | `customers.sites[]` と LINK 側 `sites` が分離。伝票保存のたびに自動追加される | 顧客にひも付く現場台帳へ1本化（`customerId` 必須）。**移行時は既存 `customers.sites[].id` をそのまま文書IDとして引継ぐ**（参照切れ防止）。既存自動登録分はそのまま引き継ぎ、**今後の新規伝票からは自動追加を廃止**（登録ボタン／現場特値／現場別請求のときのみ登録）。論理削除・`version` 追加 | No.4, No.80, No.111 |
| 3 | `materials` | 改修 | 通常資材のみ。調整品目の区別なし。同時編集後勝ち | `itemClass` (`normal` / `adjustment`)・`adjustmentType` を追加。予告改定欄・`notes`・`sourceUrl` を保持。論理削除（`isArchived`/`mergedIntoId`）・`version`（No.23）を追加。同一資材判定6項目＋メーカーで取込上書き・旧価格退避 | No.12, No.20, No.22, No.23, No.27 |
| 4 | `pricingRules` | 改修 | 資材ID切れ・`markup_on_cost` 混在。追加のみで重複蓄積（No.5/No.120 の元） | 文書IDを **`rule_${customerId}_${siteId || 'ALL'}_${materialId}`** で一意化（`materialId` 必須・分類まるごと掛け率廃止）。`method` は `fixed_price` / `percent_of_list` / `profit_margin` の3種（`markup_on_cost` 廃止）。指定範囲の一括掛け率調整は画面側（No.42）から選択資材ごとの個別ルールを一括 upsert する。`version` 追加 | No.2, No.5, No.35, No.42, No.58, No.120 |
| 5 | `slips` | 改修 | `type` は型で8種（`types.ts` L118）・実データで5種（`cover` 混在）。`groupId` は一部連動更新で参照済（`SlipManager.tsx` L2384）。`isClosed` が出庫確定と混用。行別納品日で1伝票が複数月請求に跨り得る | `type` は `outbound` / `provisional` / `return` / `reslip` の4種に整理し `cover` を `invoices` へ移管。**1伝票＝1納品日（`date`）＝1請求書（`invoiceId`）** に統一（締めまたぎは保存時・移行時に別伝票へ分割）。`isClosed` は出庫確定専用、請求締めロックは `invoiceId != null` で分離。`groupId` は出庫・仮納品・欠品再のみ束ねる（返品は対象外）。欠品出し直しは元 `groupId` を継承。`version` 追加 | No.3, No.4, No.11, No.12, No.74/75/115, No.80, No.108 |
| 6 | `estimates` | 改修 | 型・画面に `siteId`・`itemKind` は存在。採用時に伝票保存より先に `converted` へ変化（`EstimateManager.tsx` L1150） | `customerId` 必須化、`counters` 採番（`est_YYYYMM`）、`convertedSlipIds[]` で分納対応。採用時は **伝票保存と同一トランザクション／バッチ** で `estimateId` と見積 `status`・`convertedSlipIds` を同時更新 | No.3, No.12, No.99, No.116 |
| 7 | `purchaseOrders` | 改修 | 発注番号採番なし。同時編集保護なし。入荷と状態更新が別書込み | `orderNumber`（`counters` 採番）・`expectedDeliveryDate`・`version` 追加。明細に `lineId`・`isAdHoc` 追加。入荷確定は在庫加算と `status='received'` を単一トランザクションで原子実行（No.82） | No.82, No.88 |
| 8 | `invoices`＋`pages` | **新設** | なし（`slips.type='cover'` に `snapshotPages` を1文書詰め込み＝実測99%/1,039KB） | 文書ID `inv_${customerId}_${YYYY-MM}_${siteId || 'ALL'}` で一意化。`invoiceNumber` は `counters` で全顧客一意採番。控えは **`invoices/{id}/pages/{pageIndex}` サブコレクション** へ1ページ1文書で保存し、全ページ保存完了後に印刷。**請求発行画面は切替直後から開けておく**（蓋にしない） | No.51, No.59, No.118 |
| 9 | `payments` | **新設** | なし（表紙に合計数値1つのみ） | 1件ずつの入金記録。`amount`・`transferFee`（振込手数料）・`discountAmount`（入金時値引き）・`settledAmount` を分離保持。**入金登録画面は当面「蓋」** | No.59, No.118 |
| 10 | `ledger` | **新設** | なし | JDL会計月次連携用の売上・売掛・入金・手数料・値引き記帳テーブル。仕入値まちが残る伝票分は `costPendingBlocked: true` で会計確定を保留。**出力画面は当面「蓋」** | No.57, No.118 |
| 11 | `roles` | **新設** | なし（ログイン済み全員が全権限） | 役割定義（`admin` / `staff` / `link_pro` / `link_lite` / `pending`）と許可操作一覧 | No.8 |
| 12 | `users` | 改修 | LINK申請用の `companyName`・`phoneNumber`・`adminNote` 等あり。本人でも書換え可。社員文書なし | `roleId`・`isApproved` の書換えを **`firestore.rules` で `admin` 限定** に制限。`companyName`・`phoneNumber`・`adminNote` は保持。ルール適用前に社員用 `users/{uid}` を先行作成する | No.8, No.65 |
| 13 | `settings` | 改修 | 会社情報・口座・分類・メーカーと平文 `adminPassword`/`securityAnswer` が同居 | 公開可能な会社情報（`postalCode`・`address`・`phone`・`fax`・`email`・`stampImageUrl` 等）・口座（`id`付与・半角）・分類・メーカー・`featureFlags` を単一文書で保持（`version` 付き）。機密欄は `settingsPrivate` へ分離 | No.1, No.102, No.103, No.106 |
| 14 | `settingsPrivate` | **新設** | なし（`settings` に平文同居） | **`admin` のみ読み書き可**。管理者PWハッシュ・秘密の質問/答えハッシュを隔離 | No.8, No.61 |
| 15 | `counters` | **新設（内部）** | なし（日時＋乱数で衝突の恐れ） | `runTransaction` で伝票（`slip_YYYYMM`）・見積（`est_YYYYMM`）・発注（`po_YYYYMM`）・請求（`inv_YYYYMM`）の連番を原子採番 | No.11 |

---

## 4. 伝票・見積・発注の明細行（`items[]`）共通仕様

| フィールド | 型 | 必須 | 役割・ルール |
|---|---|---|---|
| `lineId` | `string` | 必須 | 明細行ごとの固有背番号（UUID等）。返品の割当先や行単位の追跡キー |
| `materialId` | `string \| null` | 条件付 | マスタ品は `materials.id` を必須連結。都度品・手打ち工事費/外注費等は `null` |
| `promotedMaterialId` | `string \| null` | 任意 | 都度品（`isAdHoc: true`）を後からマスタ昇格させた際の昇格先 `materials.id`。過去明細の品名・金額は書き換えず紐付けのみ保持（`QA id=233 (18)`） |
| `itemKind` | `'材料' \| '工事費' \| '外注費' \| 'その他'` | 必須 | 明細の種類（`No.12`） |
| `itemClass` | `'normal' \| 'adjustment'` | 必須 | 通常品目か調整品目かの区別。全画面（伝票・見積・発注・マスタ）でこの印に統一（品名の `【調整品目】` 文字列判定は廃止） |
| `adjustmentType` | `'discount' \| 'damage' \| 'other' \| null` | 調整時必須 | 調整品目の種別（値引き・破損代・その他調整）。マイナス金額を許可する行の判定に使用 |
| `isAdHoc` | `boolean` | 必須 | 都度品（取寄せ品）フラグ。`true` の場合はマスタ未登録でも保存可・在庫非連動 |
| `name` / `model` / `dimensions` / `size` / `manufacturer` / `unit` | `string` | 必須/任意 | 伝票作成時点の表示スナップショット |
| `date` / `orderDate` / `sourceSlipNo` | `string` | 任意 | 現行明細の納品日（新設計では `slip.date` と同一）・受注日・元伝票番号控えを維持 |
| `quantity` | `number` | 必須 | 受注数・数量（返品時はマイナス） |
| `deliveredQuantity` | `number` | 任意 | 実出庫数（欠品発生時の記録） |
| `returnedQuantity` | `number` | 納品行必須 | **この納品行に対して既に返品された累計数**（初期値 `0`）。返品保存・修正・削除と同一 `runTransaction` で増減し、同時の返し過ぎを防止（`QA id=233 (6)`） |
| `appliedPrice` | `number` | 必須 | 確定売価 |
| `priceLocked` | `boolean` | 必須 | 見積採用・手打ち単価の保護フラグ（`No.116`） |
| `costPrice` | `number \| null` | 条件付 | 確定仕入値（原価スナップショット）。自社工事費など原価0円は `0` で確定可 |
| `costStatus` | `'pending' \| 'confirmed'` | 必須 | **`'pending'`＝仕入値まち／`'confirmed'`＝確定済（0円確定含む）**。調整品目は既定 `'confirmed'`（`QA id=233 (8)`） |
| `allocations` | `Array<{ sourceSlipId: string; sourceLineId: string; quantity: number }>` | 返品時 | 返品行がどの納品伝票のどの明細行から何個戻すかの割当配列（複数納品またぎに対応）。既存75枚の移行時は `historyKey` を保持し、推定割当は `allocationInferred: true`、推定不能は `legacyReturnUnlinked: true` で必須対象外とする（`QA id=233 (6)`） |
| `slipItemNote` | `string` | 任意 | 行備考 |

---

## 5. 現行フィールドの「残す／移す／捨てる」対応表（`QA id=233 (9)`）

| コレクション | 残す（そのまま／型整備） | 別場所へ移す | 捨てる（廃止） |
|---|---|---|---|
| `customers` | `id`, `name`, `email`, `closingDay`（1-28または`null`）, `updatedAt` | `sites[]` → `sites` コレクション（`id` 引継ぎ） | `closingDay: 99`（`isEndOfMonth` へ置換） |
| `materials` | `id`, `category`, `name`, `manufacturer`, `model`, `dimensions`, `size`, `unit`, `listPrice`, `sellingPrice`, `costPrice`, `quantity`, `location`, `notes`, `sourceUrl`, 予告改定6欄（`previousListPrice`, `previousCostPrice`, `priceUpdatedDate`, `scheduledListPrice`, `scheduledCostPrice`, `scheduledSellingPrice`, `scheduledPriceDate`）, `updatedAt` | — | 物理削除（`isArchived`/`mergedIntoId` へ置換） |
| `pricingRules` | `id`（決定論IDへ再採番）, `customerId`, `siteId`, `materialId`, `method`（3種）, `value`, `updatedAt` | — | `method: 'markup_on_cost'`、分類まるごと（`materialId` なし）ルール |
| `slips` | `id`, `groupId`, `slipNumber`, `type`（4種）, `date`, `orderDate`, `shippingDate`, `customerId`, `customerName`, `siteId`, `siteName`, `items[]`（内 `date`, `orderDate`, `sourceSlipNo`, `slipItemNote` 含む）, `totalAmount`, `taxAmount`（参考）, `grandTotal`（参考）, `note`, `deliveryTime`, `deliveryDestination`, `orderingPerson`, `customerOrderNumber`, `receivingPerson`, `issuerPerson`, `deliveryPerson`, `receiverPerson`, `isClosed`（出庫確定専用）, `isReviewed`, `isHandled`, `isFromReslip`, `source`, `createdAt`, `updatedAt` | `type: 'cover'`, `previousBillingAmount`, `paymentReceived`, `carriedForwardAmount`, `siteSummaries`, `snapshotPages` → `invoices`＋`invoices/{id}/pages` | 1文書内の巨大 `snapshotPages` 配列、伝票内 `type: 'cover'` |
| `estimates` | `id`, `slipNumber`, `date`, `validUntil`, `customerId`, `customerName`, `siteId`, `siteName`, `status`, `receivingPerson`, `note`, `items[]`, `totalAmount`, `taxAmount`, `grandTotal`, `createdAt`, `updatedAt` | — | 乱数 `EST-` 採番（`counters` へ置換）、単数 `convertedSlipId`（`convertedSlipIds[]` へ拡張） |
| `settings` | `id`, `companyName`, `postalCode`, `address`, `phone`, `fax`, `email`, `invoiceNumber`, `stampImageUrl`, `banks[]`（`id` 付与）, `categories[]`, `manufacturers[]`, `featureFlags`, `updatedAt` | `adminPassword`, `securityQuestion`, `securityAnswer` → `settingsPrivate/security` | 平文パスワードの `settings` 保持 |
| `users` | `uid`, `email`, `displayName`, `companyName`, `phoneNumber`, `adminNote`, `customerId`, `isApproved`, `createdAt`, `updatedAt` | `role` → `roleId`（`roles.id` 参照） | 本人による `roleId`/`isApproved` 書換許可 |

---

## 6. 業務ルール・整合性・権限制御の詳細仕様（`QA id=233 (1)〜(20)` 反映）

### 6-1. 請求・控え・消費税・繰越入金（`(1)(2)(3)(4)(12)(20)`）
1. **1伝票＝1納品日＝1請求書（2026-12-11 田中さん決定）**
   - 納品日を変える場合は別伝票で作成する運用のため、1枚の納品書に複数月の納品日を混在させない。保存時または移行時（No.119）に締め日またぎの明細が混在していた場合は、月ごとに別伝票へ自動分割したうえで各伝票の `slips.invoiceId` を1つの確定請求へ紐づける。
2. **請求書の確定・控え分割・保存先行印刷**
   - 請求確定時は `invoices/{invId}`（文書ID: `inv_${customerId}_${YYYY-MM}_${siteId || 'ALL'}`）と、印刷ページごとの `invoices/{invId}/pages/{0001..N}` を保存し、対象伝票へ `invoiceId` を付与する。**すべての保存が成功した後にのみ印刷を実行**し、保存失敗時はエラーを画面表示して印刷しない（`.catch(console.error)` による握りつぶしを禁止）。
   - 取消時は `status: 'cancelled'`・`cancelledAt`・`cancelReason` を記録し、紐づく伝票の `invoiceId` を解除。再発行時は新文書（`_r2` 等）を作成し `replacesInvoiceId` / `replacedByInvoiceId` で相互連結する（同一スコープで有効請求は1件のみ）。
3. **消費税の正本と端数処理（No.51）**
   - **消費税の正本は請求書（`invoices`）** とし、税率ごとに税抜合計へ1回だけ四捨五入（インボイス端数ルール）を行う。伝票（`slips`）および現場別計算書・明細書の税額は参考値とする。
4. **締め日・締め日変更・前回御請求額・入金**
   - 末締めは `isEndOfMonth: true, closingDay: null`（締め日未登録顧客も末締め扱い）。
   - 請求期間の開始日は **前回確定請求（`previousInvoiceId`）の `periodEnd` の翌日** とする（締め日変更月も重複・抜け漏れなし）。
   - 取引0円の月を挟んでも `previousInvoiceId` を辿って前回残高を継承し、**当月売上0円の月でも繰越残高・入金があれば請求書を発行可能**とする。
   - 今回入金は `periodStart 〜 periodEnd` の `paymentDate` を持つ `payments` を集計し、`settledAmount = amount + transferFee + discountAmount` で消込・繰越計算する。
5. **蓋の扱い（切替直後の請求発行を止めない）**
   - `slips.type='cover'` 廃止後は、**請求書発行画面は `invoices`（＋`pages`）へ書き込む形で最初から開けておく**（現行の手入力前回額・入金額も `payments` 解放までの暫定入力として `invoices` 側で継続可能とする）。「蓋」をするのは `payments` 登録画面・`ledger` JDL出力画面・LINK画面・現場特値登録画面などの未運用機能に限定する。

### 6-2. 単価ルールと指定範囲一括設定（`(5)`・2026-12-11 田中さん決定）
1. **一意性と優先順**
   - 文書IDを `rule_${customerId}_${siteId || 'ALL'}_${materialId}` とし、同一顧客×同一現場（または共通）×同一資材に必ず1本のみ存在させる。
   - 適用順：**① 現場別ルール（`siteId` 一致） ＞ ② 顧客共通ルール（`siteId: null`） ＞ ③ 資材標準売価（`materials.sellingPrice`）**。
2. **分類まるごと掛け率の廃止と指定範囲一括設定**
   - 分類データが混在しているため `materialId` 空の分類まるごと／分類＋型式ルールは廃止する。
   - 「白継手」等の検索・指定範囲へ一括で掛け率・利益率を設定したい業務ニーズは、**一括単価設定画面（No.42）で検索・チェックした各資材に対し、`rule_${customerId}_${siteId || 'ALL'}_${materialId}` を一括 upsert する方式**で実現する。
3. **計算式と上下限**
   - `fixed_price`：`value > 0`（固定売価）
   - `percent_of_list`：`0 < value <= 200`、`Math.round(listPrice * value / 100)`（定価掛け率%）
   - `profit_margin`：**`0 < value <= 95`、`costPrice > 0`、`Math.round(costPrice / (1 - value / 100))`**（利益率%、100%以上・0%以下禁止）

### 6-3. 仕入値まち（`(8)`・2026-12-11 田中さん決定）
1. **状態管理**：全明細行に `costStatus: 'pending' | 'confirmed'` を持たせる。自社工事費・運賃など原価0円の行は `costPrice: 0, costStatus: 'confirmed'`（0円で確定）とできる。
2. **止める先**：`costStatus === 'pending'` の行が残っていても **お客様への請求書発行（`invoices` 確定）は止めない**。止めるのは **① 粗利の確定集計** と **② JDL会計連携（`ledger` 出力）** とする（一覧画面に締切警告を表示し、管理者による強制解除オプションを用意）。
3. **確定請求とのロック分離**：確定請求に紐づく `slips`（`invoiceId != null`）は、売値・数量・品名・合計など請求金額に関わる全欄の変更・削除を `firestore.rules` で禁止しつつ、**確定後の仕入値入力（`items[].costPrice`・`items[].costStatus`・`version`・`updatedAt` のみ更新し、売値/数量/合計など請求対象欄は完全不変）** に限って更新を許可する。

### 6-4. 採番・見積採用・欠品出し直し・取込・統合・同時編集・権限（`(7)(11)(13)(14)(15)(16)(17)(18)(19)`）
1. **採番（`counters`）の一意性範囲**
   | 対象 | カウンタID | 一意の範囲 | 備考 |
   |---|---|---|---|
   | 伝票番号（`slips.slipNumber`） | `slip_YYYYMM` | **受注（`groupId`）ごとに一意** | 出庫→仮納品書は同一番号引継、欠品再伝票は末尾 `-RES`、返品は新規番号 |
   | 見積番号（`estimates.slipNumber`） | `est_YYYYMM` | 全見積で一意 | 現行の `EST-`＋乱数6桁を廃止 |
   | 発注番号（`purchaseOrders.orderNumber`） | `po_YYYYMM` | 全発注で一意 | — |
   | 請求番号（`invoices.invoiceNumber`） | `inv_YYYYMM` | 全請求で一意 | 現行の `INV-年月` 全顧客同一番号を廃止 |
2. **見積採用と分納**：伝票の保存と同一の `writeBatch`/`runTransaction` 内で、伝票に `estimateId` を設定し、見積の `status = 'converted'` と `convertedSlipIds` への追加を同時確定する（1見積から複数伝票の分納に対応）。
3. **欠品の出し直し**：欠品伝票から再作成する出庫伝票は、新規 `groupId` ではなく **元の受注の `groupId` を継承**する。
4. **現場台帳の移行（2026-12-11 田中さん決定）**：既存の `customers.sites[]` は `id` をそのまま `sites` の文書IDへ引き継いで登録現場として移行し、今後の新規伝票からは自動追加を廃止する（登録ボタン押下／現場特値／現場別請求時のみ登録）。
5. **資材取込（背骨C）と論理削除**：取込時は `id` または同一資材判定キー（分類・品名・メーカー・型式・寸法・規格の6項目）一致で価格欄のみ上書きし、旧価格を `previousListPrice`/`previousCostPrice` へ退避。不一致は新規追加。資材・顧客・現場の削除や重複統合は物理削除せず `isArchived: true`＋`mergedIntoId` とする。
6. **顧客統合時の衝突解消**：統合対象間で同一資材の単価ルールや同名現場が衝突する場合は自動上書きせず、一覧表示して人が採用側を選ぶ。
7. **同時編集（楽観ロック）と入荷原子性**：`materials`・`customers`・`sites`・`pricingRules`・`slips`・`estimates`・`purchaseOrders`・`invoices`・`payments`・`settings` に `version` を持たせ、`firestore.rules` で更新時の `request.resource.data.version == resource.data.version + 1` を必須とする。発注の入荷処理は在庫加算と `status = 'received'` 更新を単一トランザクションで原子実行する。
8. **権限とセキュリティ（`firestore.rules`）**：
   - `users/{uid}` の `roleId`・`isApproved` の変更は **`admin` のみ許可**（本人の権限昇格を禁止）。
   - `settingsPrivate/security` は **`admin` のみ読み書き許可**。
   - 役割ベースルールを有効化する前に、必ず実社員の `users/{uid}`（`admin`/`staff`, `isApproved: true`）を先行作成してログイン疎通を確認する。

---

## 7. 実装・移行の進め方

1. **設計図の確定（今ここ：`No.117` 改訂第2版）**
   - 会社リポ（`daiei-kanki`）へプッシュし、シロへ最終精査を依頼（合格後に `dj_overview` へ反映）。
   - 設計図確定まではコードの作り変えおよび他番号の修正は止めたままにする。
2. **テーブル作り変え工事（作業場 `daiei-kanki` のみで実施）**
   - `No.118`（請求・入金・記帳テーブルおよび `counters`・`roles`・`settingsPrivate` の器作成）→ 各土台番号（`No.3・4・6・8・11・12・58・80・108` 等）を本設計図どおりに実装。
   - テーブル構造を変えるコミットは **会社リポ（`daiei-kanki`）のみ** へプッシュする。
3. **データ移行と切替（`No.119`）**
   - 稼働中データの写しを用いて移行手順・通し稽古（件数・伝票合計・月次請求額・適用単価・返品残数の前後突き合わせ、顧客重複3組統合・テスト架空客除外・締めまたぎ伝票分割・既存返品75枚の `historyKey`/推定印引継ぎ）を実施し、社長の切替承認を経て本番切替する。
