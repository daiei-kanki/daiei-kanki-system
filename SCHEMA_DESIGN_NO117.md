# COREXIA テーブル設計図（No.117 完成版）

本設計図は、2026-07-27 決定の業務前提・シロ作成の7月ER図案（`QA id=120`）・2026-12-07 田中さん確認事項をもとに統合した **No.117（土台の設計図）の完成版** です。
土台の修正（`No.2・3・4・6・8・11・12・58・80・108・118・119`）はすべてこの図のとおりの形に揃えます。

---

## 1. 設計の基本原則（合言葉）

1. **名前（文字）ではなく背番号（ID）で繋ぐ**
   - 顧客・現場・資材・単価ルール・伝票・見積・請求・入金の紐付けはすべて ID 参照を正本とする。
   - 印刷・履歴閲覧時のスナップショット表示名（`customerName`・`siteName`・明細 `name` 等）は「表示の控え」として持つが、照合・集計の鍵には使わない（未登録現場の文字入力のみ例外として検索・集計対象に含める）。
2. **Firestore に適した構造と整合性**
   - 伝票・見積・発注の明細は親ドキュメント内の `items[]` 配列として保持し、**明細1行ごとに固有の背番号 `lineId`（UUID等）** と `materialId`・`itemKind`・`costPrice` を持たせる（1伝票平均約5行のため 1MiB 上限に余裕があり、読み取り回数・速度・原子的保存を両立しつつ、`lineId` により返品突き合わせ・粗利集計の ID 連結を実現する）。
   - Firestore には外部キー制約がないため、実在チェックと権限制御を **サービス層（`firebaseService.ts`）＋ `firestore.rules`** の両面で担保する。
3. **本稼働を守りながら作業場で作る**
   - テーブル構造の作り変えは **作業場（`daiei-kanki`）側** で実施し、稼働中本番（`megatanakan`）のテーブル構造は変更しない。
   - 稼働中データの移行と切替は、全対象番号のクリア後に **No.119（移行段取り・通し稽古・件数/金額突き合わせ）** を経て1回で実施する。

---

## 2. 全体関係図（ER図）

```mermaid
erDiagram
    CUSTOMERS ||--o{ SITES : "登録現場を持つ"
    CUSTOMERS ||--o{ PRICING_RULES : "顧客別単価"
    CUSTOMERS ||--o{ SLIPS : "取引伝票"
    CUSTOMERS ||--o{ ESTIMATES : "見積書"
    CUSTOMERS ||--o{ INVOICES : "月次請求"
    CUSTOMERS ||--o{ PAYMENTS : "入金記録"
    CUSTOMERS ||--o{ LEDGER : "売掛記帳"

    SITES ||--o{ PRICING_RULES : "現場別特値(任意)"
    SITES ||--o{ SLIPS : "登録現場(任意)"
    SITES ||--o{ ESTIMATES : "登録現場(任意)"

    MATERIALS ||--o{ PRICING_RULES : "対象資材(必須)"
    MATERIALS ||--o{ SLIPS : "明細行items[].materialId"
    MATERIALS ||--o{ ESTIMATES : "明細行items[].materialId"
    MATERIALS ||--o{ PURCHASE_ORDERS : "明細行items[].materialId"

    ESTIMATES |o--o{ SLIPS : "採用で伝票化(estimateId)"
    INVOICES ||--o{ SLIPS : "請求に束ねる(invoiceId)"
    INVOICES ||--o{ PAYMENTS : "入金消込(invoiceId)"
    INVOICES ||--o{ LEDGER : "売掛台帳連携(invoiceId)"
    PAYMENTS |o--o{ LEDGER : "入金記帳(paymentId)"

    ROLES ||--o{ USERS : "役割権限(roleId)"

    CUSTOMERS {
        string id PK "顧客ID"
        string name "顧客名(重複登録不可)"
        string normalizedName "正規化名(法人格除外・重複検出用)"
        number closingDay "締め日(1-28)"
        boolean isEndOfMonth "末日締め(旧99コード廃止)"
        string email "請求書送付メール"
        boolean isArchived "無効化フラグ"
        number updatedAt "更新日時"
    }

    SITES {
        string id PK "現場ID"
        string customerId FK "顧客ID(必須)"
        string name "現場名"
        string periodLabel "着工時期等(同名別時期の区別)"
        boolean requireSpecialPricing "特別単価対象"
        boolean requireSeparateBilling "現場別請求対象"
        boolean isClosed "現場完了フラグ"
        string notes "備考"
        string inviteCode "LINK招待コード(蓋中)"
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
        string adjustmentType "discount / damage / other"
        string unit "単位"
        number listPrice "定価"
        number sellingPrice "標準売価"
        number costPrice "標準仕入値"
        number quantity "在庫数(当面触らない)"
        string location "棚番"
        number updatedAt "更新日時"
    }

    PRICING_RULES {
        string id PK "ルールID"
        string customerId FK "顧客ID(必須)"
        string siteId FK "現場ID(任意・空は全現場共通)"
        string materialId FK "資材ID(実在必須)"
        string method "fixed_price / percent_of_list / profit_margin"
        number value "金額または率(0以下禁止)"
        number updatedAt "更新日時"
    }

    SLIPS {
        string id PK "伝票ID"
        string groupId "受注束ねID(出庫・仮納品・欠品再・返品)"
        string slipNumber "伝票番号(新規一意・仮納品引継・欠品-RES)"
        string type "outbound / provisional / return / reslip"
        boolean isBillingBase "請求集計対象(仮納品・返品のみtrue)"
        string customerId FK "顧客ID(必須)"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え(未登録時は検索集計対象)"
        string estimateId FK "採用元見積ID(任意)"
        string invoiceId FK "確定請求ID(任意・ロック用)"
        array items "明細配列(lineId・materialId・itemKind・costPrice等)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        boolean isReviewed "確認済(false明示保存)"
        boolean isClosed "確定・締済フラグ"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    ESTIMATES {
        string id PK "見積ID"
        string slipNumber "見積番号"
        string customerId FK "顧客ID(必須)"
        string siteId FK "登録現場ID(任意)"
        string siteMode "registered / free / none"
        string siteName "現場名控え"
        string status "pending / accepted / rejected / converted"
        string convertedSlipId FK "変換先伝票ID(任意)"
        string validUntil "有効期限"
        array items "明細配列(lineId・materialId・itemKind・costPrice等)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        number version "楽観ロック番号"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    PURCHASE_ORDERS {
        string id PK "発注ID"
        string supplierName "仕入先名"
        string orderDate "発注日(JST)"
        string status "draft / ordered / received / cancelled"
        array items "発注明細(lineId・materialId・isAdHoc等)"
        number totalAmount "税抜合計"
        number taxAmount "消費税額"
        number grandTotal "税込合計"
        number updatedAt "更新日時"
    }

    INVOICES {
        string id PK "請求ID(新設・画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string billingMonth "請求対象月(YYYY-MM)"
        string periodStart "締め期間開始日"
        string periodEnd "締め期間終了日"
        number previousBalance "前回御請求額"
        number paymentTotal "今回御入金額合計"
        number carriedForward "繰越残高"
        number currentCharge "今回御買上額(税込)"
        number totalBilled "今回御請求額"
        array slipIds "対象伝票ID一覧"
        array siteSummaries "現場別内訳スナップショット"
        boolean isConfirmed "請求確定フラグ"
        number confirmedAt "確定日時"
        number version "楽観ロック番号"
        number updatedAt "更新日時"
    }

    PAYMENTS {
        string id PK "入金ID(新設・画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string invoiceId FK "対象請求ID(任意・消込先)"
        string paymentDate "入金日(YYYY-MM-DD)"
        number amount "入金額(正本)"
        string method "振込 / 現金 / 手形 / 相殺 / その他"
        string note "備考"
        number createdAt "登録日時"
        number updatedAt "更新日時"
    }

    LEDGER {
        string id PK "記帳ID(新設・画面は蓋)"
        string customerId FK "顧客ID(必須)"
        string invoiceId FK "関連請求ID(任意)"
        string paymentId FK "関連入金ID(任意)"
        string entryType "sales / receivable / payment"
        string entryDate "記帳日(YYYY-MM-DD)"
        number amount "金額"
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
        string roleId FK "役割ID(roles.id)"
        string customerId FK "LINK顧客ID(任意・蓋中)"
        boolean isApproved "承認済フラグ"
        number createdAt "作成日時"
        number updatedAt "更新日時"
    }

    SETTINGS {
        string id PK "設定ID(単一ドキュメント)"
        string companyName "自社名"
        string invoiceNumber "適格請求書登録番号"
        array banks "振込先口座一覧(各要素にid付与)"
        array categories "資材分類一覧"
        array manufacturers "取扱メーカー一覧"
        object featureFlags "機能の蓋開閉設定"
        number updatedAt "更新日時"
    }

    COUNTERS {
        string id PK "カウンタID(例: slip_202612)"
        number seq "最終採番番号(Transactionで加算)"
        number updatedAt "更新日時"
    }
```

---

## 3. コレクション一覧と現行からの変更点（全14コレクション）

| # | コレクション | 区分 | 現行（2026-12時点） | 新設計（No.117確定形） | 対応する問題番号 |
|---|---|---|---|---|---|
| 1 | `customers` | 改修 | `sites[]` を内包。`closingDay: 99` で末日表現。重複チェックなし。`(株)`有無重複3組・テスト架空客混在 | `sites[]` 内包を廃止し `sites` へ分離。`isEndOfMonth: boolean` を追加。法人格吸収の `normalizedName` で重複登録を阻止。重複3組を `(株)` ありへ統合しテスト架空客は移行対象外（削除） | No.3, No.6 |
| 2 | `sites` | 統合・刷新 | `customers.sites[]` と LINK 側 `sites` が別々で非連動。伝票は文字一致頼み | 顧客にひも付く現場台帳へ **1本化**（`customerId` 必須）。登録必須は「特別単価」「現場別請求」の2種のみ。同名別時期は別レコード（`periodLabel`）。未登録現場からの格上げ時に過去伝票の `siteId` を一括張替え | No.4, No.80, No.111 |
| 3 | `materials` | 改修 | 通常資材のみ。調整品目（値引き等）の区別なし | `itemClass` (`normal` / `adjustment`) と `adjustmentType` (`discount` / `damage` / `other`) を追加。マイナス金額は調整品目のみ許可（通常資材は確認警告）。同一資材判定は6項目＋メーカー（12/1確定） | No.12, No.22, No.27 |
| 4 | `pricingRules` | 改修 | 資材ID切れ・`markup_on_cost` が混在。方式違いの上書き可 | `customerId`・`materialId`（実在資材）を必須化。`siteId` 任意（空は全現場共通）。`method` は `fixed_price` / `percent_of_list` / `profit_margin` の3種とし **`markup_on_cost` を廃止**。0以下保存禁止。※現場特値の登録UI作り込みは切替後のフェーズに分離 | No.2, No.5, No.35, No.58 |
| 5 | `slips` | 改修 | `type='cover'`（請求書表紙）が混在。`groupId` 未読。明細に `lineId`・`itemKind`・`costPrice` 表示/必須制御なし。現場空欄が自動で「一般・共通」化 | `type='cover'` と請求書用フィールド（`previousBillingAmount`・`paymentReceived`・`carriedForwardAmount`・`snapshotPages`）を廃止し `invoices` へ移管。`siteMode` (`registered`/`free`/`none`) で「現場なし」を明示。`groupId` + `isBillingBase` で受注束ね・二重計上防止。`invoiceId`・`estimateId`・`version` 追加。明細 `items[]` を強化（下記4節） | No.3, No.4, No.11, No.12, No.74/75/115, No.80, No.108 |
| 6 | `estimates` | 改修 | `customerId` 欠落あり、`siteId` なし、明細の仕入値・種類不揃い | `customerId` 必須化、`siteId`・`siteMode`・`siteName`・`convertedSlipId` を追加。採用時は顧客ID・現場ID・明細 `lineId`/`materialId`/`itemKind`/`costPrice`/`appliedPrice` をそのまま伝票へ引継 | No.3, No.12, No.116 |
| 7 | `purchaseOrders` | 改修 | 未登録品が入荷時に黙って無視される | 明細 `items[]` に `lineId`・`isAdHoc`（都度品＝在庫非連動・後からマスタ昇格可）を追加 | S2/S8（都度品） |
| 8 | `invoices` | **新設** | なし（`slips.type='cover'` 1枚のみ） | 月次請求の確定・繰越・現場別内訳・発行時控えの正本テーブル。確定後は再発行しても数値不変。**画面は当面「蓋」** | No.59, No.118 |
| 9 | `payments` | **新設** | なし（表紙に合計数値1つだけ） | 1件ずつの入金記録（いつ・いくら・どの請求か）の正本。**画面は当面「蓋」** | No.59, No.118 |
| 10 | `ledger` | **新設** | なし | JDL会計月次連携用の売上・売掛・入金記帳テーブル。**画面は当面「蓋」** | No.57, No.118 |
| 11 | `roles` | **新設** | なし（ログイン済み全員が全権限） | 役割定義（`admin` / `staff` / `link_pro` / `link_lite` / `pending`）と許可操作一覧。`firestore.rules` と連動 | No.8 |
| 12 | `users` | 改修 | LINK申請の `role` のみ | 全利用者の役割ID（`roleId` → `roles.id`）を管理。LINK顧客向け機能は当面「蓋」 | No.8, No.1 |
| 13 | `settings` | 改修 | `banks[]` にIDなし、`categories[]`・`manufacturers[]` 保持 | 単一ドキュメント維持。`banks[]` 各要素に `id` 付与。`categories[]`・`manufacturers[]` を一元管理。`featureFlags` で蓋の開閉を一括管理 | No.1 |
| 14 | `counters` | **新設（内部）** | なし（日時ベースのクライアント採番で衝突の恐れ） | Firestore `runTransaction` で月次連番等を原子的に採番し、新規伝票番号の一意性を保証 | No.11 |

---

## 4. 伝票・見積・発注の明細行（`items[]`）共通仕様

明細は親ドキュメント内の `items[]` 配列に保持しつつ、以下の背番号と業務項目を **全行に統一** します。

| フィールド | 型 | 必須 | 役割・ルール |
|---|---|---|---|
| `lineId` | `string` | 必須 | 明細行ごとの固有背番号（UUID等）。返品の突き合わせ（`sourceLineId`）や行単位の追跡キー |
| `materialId` | `string \| null` | 条件付 | マスタ品は `materials.id` を必須連結。都度品・手打ち工事費/外注費等は `null` |
| `itemKind` | `'材料' \| '工事費' \| '外注費' \| 'その他'` | 必須 | 明細の種類（`No.12`） |
| `itemClass` | `'normal' \| 'adjustment'` | 必須 | 通常品目か、調整品目（値引き・破損代・その他調整）かの区別 |
| `isAdHoc` | `boolean` | 必須 | 都度品（取寄せ品）フラグ。`true` の場合はマスタ未登録でも保存可・在庫非連動・後からマスタ昇格ボタンあり |
| `name` / `model` / `dimensions` / `size` / `manufacturer` / `unit` | `string` | 必須/任意 | 伝票作成時点の表示スナップショット |
| `quantity` | `number` | 必須 | 数量（出庫予定数・返品数など） |
| `deliveredQuantity` | `number` | 任意 | 実出庫数（欠品発生時の記録） |
| `appliedPrice` | `number` | 必須 | 確定売価（見積・手打ちロック対象） |
| `priceLocked` | `boolean` | 必須 | 見積採用・手打ち単価の保護フラグ（`No.116`） |
| `costPrice` | `number \| null` | 必須 | 確定仕入値（原価スナップショット）。粗利計算の正本（`No.12`） |
| `costPending` | `boolean` | 必須 | 「仕入値まち」印。通常品目で `costPrice` が空または `0` の場合に `true`（調整品目は対象外）。**`costPending === true` の行を含む伝票は請求書発行をブロック**。期限（仕入先締日20日→翌月10日／売り先締日の早い方）で一覧警告（発注は止めない） |
| `sourceSlipId` / `sourceLineId` | `string \| null` | 返品時必須 | 返品行がどの納品伝票・どの明細行（`lineId`）に対する返品かを背番号で連結（`No.74・75・115`） |
| `slipItemNote` | `string` | 任意 | 行備考 |

---

## 5. 確定した重要仕様まとめ（未決事項の最終回答）

1. **明細の置き場所（`S15` 未決1）**
   - `slips.items[]` / `estimates.items[]` / `purchaseOrders.items[]` の親内配列を維持し、全行に **`lineId`（固有ID）＋ `materialId` ＋ `itemKind` ＋ `costPrice` ＋ `costPending` ＋ `isAdHoc`** を持たせる。
2. **請求書の表紙（`slips.type='cover'`）の扱い（`S15` 未決2）**
   - `slips` 内の `type='cover'` を廃止し、新設 **`invoices`** へ1本化する（入金明細は **`payments`**、JDL連携は **`ledger`**）。2重持ちを完全に防ぐ。画面は当面「蓋」。
3. **伝票番号と受注の束ね（`No.11`・`No.108`）**
   - 既存伝票の番号は変更しない。新規作成分から `counters` の `runTransaction` による一意採番とする。
   - 出庫伝票 → 仮納品書は同一番号を引き継ぎ、欠品再伝票は末尾 `-RES` を付与する現行運用を維持する。
   - 同一受注の一連の伝票（出庫・仮納品・欠品再・返品）は `groupId` で束ね、請求集計は **`isBillingBase === true`**（仮納品書・返品）のみを対象にして二重計上を防ぐ。
4. **顧客重複3組とテスト架空客（`No.6`｜2026-12-07 田中さん確定）**
   - `(株)` 有無ちがいの3組（`道東電機（株）`・`（株）小澤建設`・`（株）上光工務店`）はすべて **「（株）あり」の1件に統合**（関連伝票・見積・単価ルールの `customerId` も付け替え、締め日も正規側へ統一）。
   - テスト架空客（`まるばつ設備`・`●✖️設備`・`（要確認）` 等）およびそれに紐づくテスト伝票（計8件等）は **新環境移行時に削除（移行対象外）** とする。
5. **単価ルールの整理（`No.2`・`No.58`｜2026-12-07 田中さん実行済）**
   - 原価加算（`markup_on_cost`）は廃止し、`fixed_price` / `percent_of_list` / `profit_margin` に統一する。
   - 本番データの不整合3,749本および定価掛け率161本は控え保存のうえ削除済み（固定単価9本のみ残存）。現場特値の本格的な登録UI作り込みは、作業場切替後のフェーズで実施する。
6. **銀行口座・資材分類・メーカー（`settings`）**
   - 件数が少なく一覧一括取得が前提のため、別コレクションへ分けず `settings` 単一ドキュメント内の配列（口座には `id` 付与）で一元管理する。

---

## 6. 実装・移行の進め方とリポジトリ運用ガード

1. **設計図の確定（今ここ：`No.117` の設計合意）**
   - 田中さん最終確認 → シロへ提出して `dj_overview` へ反映してもらう。
2. **テーブル作り変え工事（作業場 `daiei-kanki` のみで実施）**
   - `types.ts`・`services/firebaseService.ts`・`firestore.rules` を本設計図のとおりに改修（`No.118`・`No.4`・`No.12`・`No.6`・`No.3`・`No.11`・`No.108`・`No.8`・`No.80`）。
   - **重要**：テーブル構造を変更するコミットは **作業場（`daiei-kanki`）のみ** へプッシュし、稼働中本番（`megatanakan`）のデータ構造には触れない。
3. **データ移行と切替（`No.119`）**
   - 問題番号をクリアした後、稼働中データの写しで通し稽古（件数・伝票合計・月次請求額・適用単価の前後突き合わせ）を実施し、社長の切替承認を経て本番切替する。
