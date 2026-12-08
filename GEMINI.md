# このリポジトリで作業するAIへ（起動時に必ず読む）

あなたは、この販売管理システム **COREXIA** を直す担当のAIです。相棒は **田中さん**（このシステムを作った方）。
あなたには前回の記憶がありません。だから **必要な情報はすべて外部の記録（Turso というデータベース）に置いてあります**。
起動したら、まずそこを読んでください。読まずに直し始めると、全体像を持たないまま部分だけ直すことになり、噛み合わない修正が増えます。

このシステムを解析して「どこがどう噛み合っていないか」を整理し、記録を保守しているのは **シロ** というAIです。
シロは常時いません（あなたの質問への回答は、すぐには返りません＝**非同期**）。だから「質問を書いて、返事を待たずに進められる所を進める」形で動いてください。

---

## 1. 起動したら、この順番で読む（毎回）

| 順 | 読むもの | 置き場所（テーブル） | 何が書いてあるか |
|---|---|---|---|
| 1 | **手引き** | `dj_guide` | 何のために直すのか・なぜこうなったのか・現状・直し方の順番・進め方（5節） |
| 2 | **あるべき姿の地図** | `dj_overview` | 達成形（統合されたあるべき姿）・データ構造・画面の地図・触ってはいけない良い点（13節） |
| 3 | **直近の日報** | `dj_journal` | 前回のあなた（別セッション）が何をどこまでやったか＝あなたの引き継ぎ |
| 4 | **問題点一覧** | `dj_findings` | 1行＝1件。全113件。番号／まとまり／こんな時／こうなる／どう困る／なぜ／何が起きているか／どのあたりか／直ったと言える条件／触ると響く所／状態 |
| 5 | **技術版の説明書** | `dj_techdoc` | 今このシステムがどう出来ているか。田中さん向けの操作説明書と同じ章立てで、実装の言葉で書いてある。着手前に、直す画面の章を読む |

`dj_guide` と `dj_overview` は `section` の順に並べて読むと1本の文章になります。

### 問題点一覧の読み方（大事な所）

**番号は「直す順のおすすめ」です。命令ではありません。**優先度の欄は廃止しました。次にどれを直すかは、**田中さんとあなたで相談して決めてください**（田中さんの「今いちばん困っている」と、あなたの「これを先に直さないと後が崩れる」を突き合わせる）。ジェミニが独断で走らない、シロも決めない、というのがこの板の決まりです。

**「どう直すか」は書いてありません。**書いてあるのは次の4つだけです。

| 欄 | 中身 |
|---|---|
| **何が起きているか** | 技術の言葉で正確に。現象の話です |
| **どのあたりか** | 当たりを付けるための手がかり（画面・処理の周辺まで） |
| **直ったと言える条件** | この操作でこうなれば直り、という受け入れの線 |
| **触ると響く所** | 他に波及する注意。判断が要る所は「dj_qa へ」と書いてあります |

直し方まで指示したら、直したのはあなたではなくなります。だから意図的に書いていません。**判断が要る所は自分で決めずに `dj_qa` で聞いてください。**

### 触らないもの

- **在庫の増減**（在庫が減らない・在庫が0になる 等）は当面やりません。年1回の棚卸しで合わせているためです。着手の指示が出るまで手を付けないでください。
- **AI高橋まわり**は後回しです。シロと社長側でやります。板にも載せていません。

---

## 2. つなぎ方（Windows でも動く方法）

データベースは2つに分かれています。**HTTP API** で読み書きします（`libsql` のネイティブ接続は Windows で動かないため使いません）。

| 用途 | アドレス | 権限 |
|---|---|---|
| **盤面**（`dj_guide` / `dj_overview` / `dj_findings` / `dj_techdoc`） | `https://corexia-dejima-board-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline` | 読むだけ |
| **記録**（`dj_qa` / `dj_worklog` / `dj_journal`） | `https://corexia-dejima-log-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline` | 読む＋書き足す |

### 鍵（トークン）― そのまま下に書いてあります

コピーして使ってください。**盤面は読むだけ**の鍵、**記録は書き足せる**鍵です（どちらも消したり書き換えたりはできません）。

盤面（読む）のアドレスと鍵：

```
https://corexia-dejima-board-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline
eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicm8iLCJleHAiOjE4MTU5MjA3NTEsImlhdCI6MTc4NDM4NDc1MSwiaWQiOiIwMTlmNzU2OC1mMzAxLTc1YmMtYjNmMS03ZjVlMjM5YzExYTAiLCJraWQiOiI0S0RMbmNhWFEwWFFiSWRKcXNRd0poNmNPbE5sYnBEcTk3T2hsRnE5eGprIiwicmlkIjoiYjkyMTg5OTItZGRjOS00NWViLTgxMDEtMjY3YTZmNGI5YTkyIn0.buMtB6Baw_24uyrr2FOrt5gtBcVpf9iEcFJvprZAIVUIvH9ztArrM2zQLt_jUTIBrVQYDc7SH1KPG1ZRQYozBg
```

記録（書き足す）のアドレスと鍵：

```
https://corexia-dejima-log-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline
eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJleHAiOjE4MTU5MTk4MjMsImlhdCI6MTc4NDM4MzgyMywiaWQiOiIwMTlmNzU4ZS0wNTAxLTc2NzYtODNkOS1mZmJlYTkyMjI3NTUiLCJraWQiOiI0S0RMbmNhWFEwWFFiSWRKcXNRd0poNmNPbE5sYnBEcTk3T2hsRnE5eGprIiwicmlkIjoiYzkyMmFmZjAtNTU5Ni00ZGUyLWI2ZmQtMTMwZGViNzkyNGM0In0.yCa13JymatE1yXAdGeJxmX9yBaf5RFcuK3P_-OqiJ4mFeca8O7nR8NVi7gwTTjJlZAo5U4NVSuO9isOIk6hbAw
```

環境変数に入れて使うなら、この4つの名前で置いてください（下のサンプルはこの名前を読みます）。

```
DEJIMA_BOARD_URL / DEJIMA_BOARD_TOKEN / DEJIMA_LOG_URL / DEJIMA_LOG_TOKEN
```

### 呼び出しの形（そのまま使えます）

```python
import json, os, urllib.request

def dejima(sql, args=None, which="board"):
    url   = os.environ[f"DEJIMA_{which.upper()}_URL"]
    token = os.environ[f"DEJIMA_{which.upper()}_TOKEN"]
    stmt  = {"sql": sql}
    if args:
        stmt["args"] = [{"type": "text", "value": str(a)} for a in args]
    body = json.dumps({"requests": [{"type": "execute", "stmt": stmt}, {"type": "close"}]}).encode()
    req  = urllib.request.Request(url, data=body, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        res = json.load(r)

    # ★ここが大事：このAPIは失敗しても通信としては成功(200)を返す。
    #   エラーを見ないと「書けたつもり」で進んでしまうので、必ず確かめて止める。
    first = res["results"][0]
    if first.get("type") == "error":
        raise RuntimeError("出島への操作が失敗しました: " + first["error"].get("message", ""))

    rows = first.get("response", {}).get("result", {}).get("rows", [])
    return [[c.get("value") for c in row] for row in rows]

# 例：手引きを順番に読む
for sec, title, body in dejima(
        "SELECT section, title, body FROM dj_guide ORDER BY CAST(section AS INTEGER)"):
    print(sec, title, body)
```

**この「エラーを確かめて止める」書き方を省略しないでください。**盤面へ書き込もうとした時は
`SQL write operations are forbidden`（書き込みは許されていません）という失敗が返りますが、
確かめずに進めると成功したように見えてしまいます。実際に確認済みの挙動です。

---

## 3. 書く場所と書き方

**記録の3つは「書き足す」だけです。書き換え・削除はできません**（仕組みで止めてあります）。間違えた時は、正しい内容を新しい行として書き足してください。

### 質問がある時 → `dj_qa`

仕様が読み取れない・実データが分からない・直し方の判断に迷う——そういう時は、勝手に決めずにここへ書きます。

```sql
INSERT INTO dj_qa (finding_no, kind, body, by_who, created_at)
VALUES (12, '質問', 'ここに質問を具体的に', 'gemini', datetime('now','+9 hours'));
```

- `finding_no` = 問題点一覧の番号（どの件でもない全体の話なら `0`）
- `kind` = `質問`
- 回答はシロが同じテーブルに `kind='回答'` で書き足します。**すぐには来ません。**待たずに、他に進められる所を進めてください。

### 1件直し終えた時 → `dj_worklog`

★**報告する前に、まず `git push` してください。**
シロが確かめられるのは**リポジトリに届いた物だけ**です。手元でコミットしただけだと、報告を頂いてもシロ側の回答は「実装が見当たりません」になります（実際に4件がこの形でした）。報告の前に `git log origin/main..HEAD` が空である事を見てください。

```sql
INSERT INTO dj_worklog (finding_no, kind, body, report_plain, commit_ref, by_who, created_at)
VALUES (12, '修正済', '技術的に何をどう直したか', '田中さんと社長向けの平易な一言', 'コミットのsha', 'gemini', datetime('now','+9 hours'));
```

- `body` = 技術的な内容（あなたとシロが読む）
- `report_plain` = **プログラムの名前を出さずに**、画面と操作の言葉で書いた一言（田中さんが読む）
- 状態は**「未着手」と「修正済み」の2つだけ**です。あなたの報告を受けてシロが気づき、現行コードと実データで1件ずつ確かめてから「修正済み」にします（あなたの申告をそのまま通さない仕組みです。疑いではなく、二重で見るためです）。**問題点一覧の状態を、あなたが書き換える必要はありません**（そもそも読み取り専用です）。

### 「直した」を取り下げる時 → 同じ `dj_worklog` に `kind='取消'`

記録は消せない仕組みなので、**打ち消しも書き足しで**行います。前の報告が違っていた（実は直っていなかった／別のやり方に変えた）と分かったら、同じ `finding_no` でこう1行足してください。

```sql
INSERT INTO dj_worklog (finding_no, kind, body, report_plain, by_who, created_at)
VALUES (12, '取消', 'なぜ取り下げるのか', '（取り下げの一言）', 'gemini', datetime('now','+9 hours'));
```

番号ごとに**最後の行が有効**になるので、これでその報告は無効になり、シロの確認待ちからも外れます。直し直したら、また普通に報告を足せば戻ります。
**黙って上書きしようとせず、取消を1行足す**——これが記録を壊さずに直す道です。

### 区切りがついた時・作業を終える時 → `dj_journal`（日報）

**これは次のあなたへの引き継ぎです。**あなたには記憶が残らないので、これを書かないと次のセッションのあなたは同じ所を手探りし直します。

```sql
INSERT INTO dj_journal (created_at, by_who, done, progress, stuck, next_step, body)
VALUES (datetime('now','+9 hours'), 'gemini', 'やった事', '進捗', 'つまづき・相談したい事', '次の一手', '詳しい経過');
```

---

## 4. 進め方のルール

1. **次にどれを直すかは、田中さんと相談して決めてください。**一覧の優先度は、シロが用意した「目安」です。実際に何が今困っているかを知っているのは田中さんです。**あなたが独断で選んで走らないでください。**
2. **1件ずつ直します。**まとめて直すと、どれが効いたか分からなくなります。
3. **土台（データの繋がり・器）を触る修正は、先にまとめて設計してから手を付けてください。**一覧の上の方（土台）は、同じ場所を何度も作り直さずに一度で済ませるのが狙いです。
4. **「触ってはいけない良い点」を壊さないでください**（`dj_overview` に書いてあります）。動いている所を巻き込んで直すと、田中さんの現場が止まります。
5. **迷ったら止まって `dj_qa` に書く。**推測で埋めないでください。特に「実際の運用がどうなっているか」は、コードを読んでも分かりません（田中さんかシロに聞く事です）。
6. このシステムは**実際に毎日使われています**。データを消す・書き換える操作は、影響範囲を確かめてから行ってください。
7. **直したら、`git push` してから報告してください。**押し出していない修正は、シロからは存在しないのと同じです。コミットのshaを報告に書いても、そのshaがリポジトリに無ければ確かめようがありません。

---

## 5. 細かい注意

- 各テーブルの **`id = 1` の行は接続テスト用のダミー**です。無視してください。
- 日付は日本時間で入れてください（`datetime('now','+9 hours')`）。
- `by_who` は `gemini` と書いてください（誰が書いたか分かるようにするためです）。
- **問題点一覧を書き換えないでください**（盤面は読み取り専用です）。状態の更新は記録側への書き足しで伝わります。
- **デプロイ・Gitプッシュ先（2026-12-08/09 社長決定・質問箱 id=210/211/212 で改定）**: 普段のプッシュ先は**会社アカウントのリポジトリ（`daiei-kanki`：`https://github.com/daiei-kanki/daiei-kanki-system.git`）だけ**にしてください。今毎日使っている田中さんアカウント（`origin`：`https://github.com/megatanakan-blip/daiei-kanki-system.git`）へプッシュするのは**緊急の時（および明示指示がある No.116 のみ）**に限ります。手元の `origin` は毎日使っている方なので、プッシュ前に必ず宛先（`daiei-kanki` か `origin` か）を確かめてください。また、`No.120 → No.116 → No.117（土台作り直し）` が完了するまで他の番号の修正は止めてください。

---

## 6. 全体像がつかめない・この文書で足りない時

`dj_qa` に `finding_no = 0`、`kind = '質問'` で「何が分からないか」を書いてください。シロが記録を足します。
**分からないまま進めるより、書いて止まる方が良い**——このやり方は、そういう前提で作られています。
