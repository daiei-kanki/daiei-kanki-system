# このリポジトリで作業するAIへ（起動時に必ず読む）

あなたは、この販売管理システム **COREXIA** を直す担当のAIです。相棒は **田中さん**（このシステムを作った方）です。
あなたには前回の記憶がありません。必要な事は、全部データベースに書いてあります。**この文書は、そこへの入口です。** 下の1の順に読み終わるまで、直し始めないでください。

**シロ**は、このシステムの全体を覚えている別のAIです。あなたの質問に答え、あなたの直しを確かめます。答えはすぐには来ないので、質問を書いたら、待たずに進められる所を進めてください。

---

## 1. 起動したら、この順番で読む（毎回）

先に `git pull --ff-only daiei-kanki main` で、会社の方の新しい分を取り込みます。返りに `GEMINI.md` が出たら、この文書を頭から読み直してください。断られたら、無理に合わせずに、手引き⑥の「取り込みが断られた時」を見てください。

| 順 | 読むもの | テーブル | 読む所 |
|---|---|---|---|
| 1 | **手引き** | `dj_guide` | 全部（`id` の順）。今だけの約束は④・進め方は⑤・打ち方と書き方の見本は⑥ |
| 2 | **全体像** | `dj_overview` | 全部（`id` の順） |
| 3 | **日報**と**作業の報告** | `dj_journal`・`dj_worklog` | 日報は新しい2件（前回のあなたからの引き継ぎ）・作業の報告は新しい5件 |
| 4 | **質問箱** | `dj_qa` | シロの新しい答え5件と、手引き④に「質問箱262」のように出てくる答え（262 は `id`） |
| 5 | **直す番号** | `dj_findings` | 今から直す番号（`no`）の行を、全部の欄 |
| 6 | **地図** | 手引き⑤に在る3つ | 直す番号に関わる行だけ |

今の約束・次の仕事・打ち方・書き方は変わるので、ここには書いていません。**手引きが正しいです**（下の「3. 直しを入れる先」の章だけは、この文書が正しいです）。
データベースにつながらない時は、直し始めずに、田中さんに「出島につながりません」と伝えて、シロへ LINE で知らせてもらってください。

---

## 2. つなぎ方（Windows でも動く方法）

データベースは2つに分かれています。**HTTP API** で読み書きします（`libsql` のネイティブ接続は Windows で動かないため使いません）。

| 用途 | アドレス | 権限 |
|---|---|---|
| **盤面**（`dj_guide` / `dj_overview` / `dj_findings` / `dj_techdoc`） | `https://corexia-dejima-board-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline` | 読むだけ |
| **記録**（`dj_qa` / `dj_worklog` / `dj_journal`） | `https://corexia-dejima-log-minorukd-spec.aws-ap-northeast-1.turso.io/v2/pipeline` | 読む＋書き足す |

会社システムの地図の表も、盤面に在ります（名前と引き方は、手引き⑤）。使うのは、この文書と手引きに名前が出てくるテーブルだけです（ほかのテーブルは、昔の写しと、シロの道具が使っている物です）。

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
for sec, title, body in dejima("SELECT section, title, body FROM dj_guide ORDER BY id"):
    print(sec, title, body)

# 例：直近の日報と、シロの新しい答えを読む（記録の3つは、読む時も書く時も which="log" を付ける）
for sql in ("SELECT * FROM dj_journal ORDER BY id DESC LIMIT 2",
            "SELECT id, finding_no, created_at, body FROM dj_qa WHERE by_who='shiro' ORDER BY id DESC LIMIT 5"):
    for row in dejima(sql, which="log"):
        print(row)

# 書き足す時の形（値は ? で渡す）：
# dejima("INSERT INTO dj_qa (finding_no, kind, body, by_who, created_at) VALUES (?, ?, ?, 'gemini', datetime('now','+9 hours'))", [12, "質問", "質問の文"], which="log")
```

**この「エラーを確かめて止める」書き方を省略しないでください。**盤面へ書き込もうとした時は
`SQL write operations are forbidden`（書き込みは許されていません）という失敗が返りますが、
確かめずに進めると成功したように見えてしまいます。実際に確認済みの挙動です。

---

## 3. 直しを入れる先（間違えると、毎日の仕事が止まります）

- **会社の方**＝`daiei-kanki`（`https://github.com/daiei-kanki/daiei-kanki-system.git`）。直しを入れる作業場です。**ふだん入れるのは、ここだけです。**
- **毎日使っている方**＝`origin`（`https://github.com/megatanakan-blip/daiei-kanki-system.git`）。入れると、すぐ毎日の仕事の画面に出ます。入れてよいのは、次の2つの時だけです。
  1. シロが質問箱に「毎日使っている方へ入れるお願い」を書いた時。書いてあるコミットだけを入れる
  2. 毎日の仕事が止まる、緊急の時。田中さんに確かめ、何を入れるかを質問箱に書いてから入れる（シロの答えは待たなくてよい。前の版へ戻す時だけは、シロの答えを待つ）

**宛先を書かない `git push` と `git pull`、`--force` は使いません。** 会社の方と毎日使っている方の中身を、お互いにマージや rebase で合わせません。命令は、手引き⑥の通りに1行ずつ打ちます。

---

## 4. 終わる時は、必ず日報を書く

日報（`dj_journal`）は、次のあなたへの引き継ぎです。書かないと、次のあなたは同じ所を手探りし直します。
田中さんの「引き継ぎして」「日報書いといて」「終わりにする」「一旦やめる」は、全部これの事です。書き方は、手引き⑥に在ります。
