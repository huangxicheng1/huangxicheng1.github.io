#!/usr/bin/env python3
"""汇总本机各个 agent harness 的 token 用量，产出 usage-data.json。

数据来源（只读，不修改任何东西）：
  hermes    %LOCALAPPDATA%/hermes/state.db  -> sessions + messages
  codex     ~/.codex/sessions/**/rollout-*.jsonl -> token_usage_record
  opencode  ~/.local/share/opencode/opencode.db -> session_v2 + session_message
  zcode     ~/.zcode/cli/db/db.sqlite -> model_usage（逐次模型调用）
  workbuddy ~/.workbuddy/projects/**/*.jsonl -> providerData.usage
  dsh       ~/.dsh/dsh-claude-style/usage.json -> 缺文件时退回 tools/dsh-snapshot.json

口径：
  total = 新输入 + 缓存读取 + 输出   （即真正被模型处理的 token 总量）
  跨天会话按消息时间戳分摊到各天（精确到日的只有 codex 的逐次调用记录）。
时区：Asia/Shanghai（UTC+8）。

用法： python tools/token_usage.py [--out usage-data.json] [--quiet]
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

TZ = dt.timezone(dt.timedelta(hours=8))
HOME = Path.home()
OUT_DEFAULT = Path(__file__).resolve().parent.parent / "usage-data.json"


def day_of(ts) -> str | None:
    """时间戳（epoch 秒/毫秒 或 ISO 字符串）-> 本地日期 YYYY-MM-DD。"""
    if ts is None or ts == "":
        return None
    try:
        if isinstance(ts, str):
            s = ts.strip()
            if s.replace(".", "", 1).isdigit():
                ts = float(s)
            else:
                d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
                if d.tzinfo is None:
                    d = d.replace(tzinfo=dt.timezone.utc)
                return d.astimezone(TZ).date().isoformat()
        f = float(ts)
        if f > 1e11:  # 毫秒
            f /= 1000.0
        return dt.datetime.fromtimestamp(f, TZ).date().isoformat()
    except Exception:
        return None


class Bucket:
    """按 (date, harness, model) 聚合。"""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, str, str], dict] = {}

    def add(self, day: str, harness: str, model: str, *, fresh=0, cached=0, out=0,
            reasoning=0, calls=0, sessions=0) -> None:
        if not day:
            return
        key = (day, harness, model or "unknown")
        r = self.rows.setdefault(key, {"date": day, "harness": harness, "model": model or "unknown",
                                       "fresh": 0, "cached": 0, "out": 0, "reasoning": 0,
                                       "calls": 0, "sessions": 0})
        r["fresh"] += int(fresh or 0)
        r["cached"] += int(cached or 0)
        r["out"] += int(out or 0)
        r["reasoning"] += int(reasoning or 0)
        r["calls"] += int(calls or 0)
        r["sessions"] += int(sessions or 0)


def split_by_messages(total: int, weights: dict[str, float]) -> dict[str, int]:
    """把整数总量按权重分摊到各天，保证相加仍等于 total。"""
    if not weights:
        return {}
    s = sum(weights.values())
    if not s:
        return {}
    out: dict[str, int] = {}
    acc = 0.0
    items = sorted(weights.items())
    for i, (day, w) in enumerate(items):
        if i == len(items) - 1:
            out[day] = total - acc_value(out)
        else:
            share = int(round(total * w / s))
            out[day] = share
            acc += share
    return {d: v for d, v in out.items() if v}


def acc_value(d: dict[str, int]) -> int:
    return sum(d.values())


# ---------------------------------------------------------------- hermes
HERMES_SNAPSHOT = Path(__file__).resolve().parent / "hermes-snapshot.json"


def _hermes_from_snapshot(bucket: Bucket, info: dict) -> dict:
    """hermes 已不在本机时，用仓库里冻结的最后一份账本兜住历史。"""
    if not HERMES_SNAPSHOT.exists():
        info["detail"] = "未找到 state.db，也没有历史快照"
        return info
    try:
        snap = json.loads(HERMES_SNAPSHOT.read_text(encoding="utf-8"))
    except Exception as exc:
        info["detail"] = f"历史快照解析失败：{exc}"
        return info
    days_seen: set[str] = set()
    for r in snap.get("rows") or []:
        day = r.get("date")
        if not day:
            continue
        bucket.add(day, "hermes", r.get("model") or "unknown",
                   fresh=r.get("fresh", 0), cached=r.get("cached", 0), out=r.get("out", 0),
                   reasoning=r.get("reasoning", 0), calls=r.get("calls", 0))
        days_seen.add(day)
    info["sessions"] = int(snap.get("sessions") or 0)
    info["label"] = "Hermes（快照）"
    info["frozen"] = True
    info["detail"] = (f"{info['sessions']} 个会话 / {len(days_seen)} 天"
                      f"（本地账本已不存在，沿用 {str(snap.get('frozen_at', ''))[:10]} 的快照）")
    return info


def collect_hermes(bucket: Bucket) -> dict:
    db = Path(os.environ.get("LOCALAPPDATA", HOME / "AppData/Local")) / "hermes" / "state.db"
    info = {"id": "hermes", "label": "Hermes", "sessions": 0, "detail": ""}
    if not db.exists():
        return _hermes_from_snapshot(bucket, info)
    con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cols = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
    want = ["id", "model", "started_at", "last_activity_at", "input_tokens", "output_tokens",
            "cache_read_tokens", "cache_write_tokens", "reasoning_tokens", "api_call_count"]
    have = [c for c in want if c in cols]
    rows = con.execute(f"SELECT {', '.join(have)} FROM sessions").fetchall()

    # 每天消息数作为分摊权重
    weights: dict[str, dict[str, float]] = defaultdict(dict)
    try:
        for m in con.execute("SELECT session_id, timestamp FROM messages"):
            day = day_of(m[1])
            if day:
                weights[m[0]][day] = weights[m[0]].get(day, 0) + 1
    except Exception:
        pass

    for r in rows:
        fresh = (r["input_tokens"] or 0) - 0
        cached = r["cache_read_tokens"] or 0
        out = r["output_tokens"] or 0
        reason = r["reasoning_tokens"] or 0
        if not (fresh or cached or out):
            continue
        w = weights.get(r["id"]) or {}
        if not w:
            d = day_of(r["last_activity_at"]) or day_of(r["started_at"])
            if d:
                w = {d: 1.0}
        if not w:
            continue
        info["sessions"] += 1
        model = (r["model"] or "unknown") if "model" in have else "unknown"
        for day, f in split_by_messages(fresh, w).items():
            bucket.add(day, "hermes", model, fresh=f)
        for day, c in split_by_messages(cached, w).items():
            bucket.add(day, "hermes", model, cached=c)
        for day, o in split_by_messages(out, w).items():
            bucket.add(day, "hermes", model, out=o)
        # 会话计数落在最后活跃日
        last = day_of(r["last_activity_at"]) or max(w)
        bucket.add(last, "hermes", model, calls=r["api_call_count"] or 0, sessions=1)
        _ = reason
    con.close()
    info["detail"] = f"{info['sessions']} 个会话"
    return info


# ---------------------------------------------------------------- codex
def _codex_lines(path: Path, skipped: list[str] | None = None):
    if path.suffix == ".zst":
        try:
            import zstandard  # type: ignore
        except ImportError:
            # 缺 zstandard 时不能静默跳过：把跳过记下来，让 detail 里能看见覆盖缺口
            if skipped is not None:
                skipped.append(path.name)
            return
        with open(path, "rb") as fh:
            dctx = zstandard.ZstdDecompressor()
            with dctx.stream_reader(fh) as reader:
                import io
                for line in io.TextIOWrapper(reader, encoding="utf-8"):
                    yield line
        return
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            yield line


def collect_codex(bucket: Bucket) -> dict:
    info = {"id": "codex", "label": "Codex CLI", "sessions": 0, "detail": ""}
    base = HOME / ".codex"
    if not base.exists():
        info["detail"] = "未找到 ~/.codex"
        return info
    files = sorted(glob.glob(str(base / "sessions" / "**" / "rollout-*.jsonl*"), recursive=True))
    files += sorted(glob.glob(str(base / "archived_sessions" / "rollout-*.jsonl*")))
    seen: set[str] = set()
    calls = 0
    skipped: list[str] = []
    for fp in files:
        p = Path(fp)
        session_seen = False
        current_model = ""
        try:
            for line in _codex_lines(p, skipped):
                if '"model"' not in line and '"token_usage_record"' not in line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                rtype = rec.get("type")
                pl = rec.get("payload") or {}
                # turn_context / session_meta 里带着当前模型，供缺 model 的用量记录兜底
                if rtype in ("turn_context", "session_meta") and pl.get("model"):
                    current_model = str(pl["model"])
                    continue
                if rtype != "token_usage_record":
                    continue
                rid = pl.get("response_id") or ""
                if rid and rid in seen:
                    continue
                if rid:
                    seen.add(rid)
                u = pl.get("usage") or {}
                day = day_of(rec.get("timestamp"))
                if not day:
                    continue
                inp = int(u.get("input_tokens") or 0)
                cached = int(u.get("cached_input_tokens") or 0)
                fresh = max(inp - cached, 0)
                bucket.add(day, "codex", pl.get("model") or current_model or "unknown",
                           fresh=fresh, cached=cached,
                           out=int(u.get("output_tokens") or 0),
                           reasoning=int(u.get("reasoning_output_tokens") or 0),
                           calls=1)
                calls += 1
                session_seen = True
        except Exception:
            continue
        if session_seen:
            info["sessions"] += 1
    info["detail"] = f"{info['sessions']} 个会话 / {calls} 次调用"
    if skipped:
        info["skipped_zst"] = len(skipped)
        info["detail"] += f"（{len(skipped)} 个 .zst 归档未解压：缺 zstandard）"
    return info


# ---------------------------------------------------------------- opencode
def collect_opencode(bucket: Bucket) -> dict:
    info = {"id": "opencode", "label": "opencode", "sessions": 0, "detail": ""}
    db = HOME / ".local" / "share" / "opencode" / "opencode.db"
    if not db.exists():
        info["detail"] = "未找到 opencode.db"
        return info
    con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT id, model, tokens_input, tokens_output, tokens_reasoning, "
            "tokens_cache_read, tokens_cache_write, time_created, time_updated FROM session_v2"
        ).fetchall()
    except sqlite3.Error:
        info["detail"] = "session_v2 不可读"
        return info

    weights: dict[str, dict[str, float]] = defaultdict(dict)
    try:
        for m in con.execute("SELECT session_id, time_created FROM session_message"):
            d = day_of(m[1])
            if d:
                weights[m[0]][d] = weights[m[0]].get(d, 0) + 1
    except sqlite3.Error:
        pass

    for r in rows:
        fresh_in = int(r["tokens_input"] or 0)
        cached = int(r["tokens_cache_read"] or 0)
        out = int(r["tokens_output"] or 0)
        reason = int(r["tokens_reasoning"] or 0)
        if not (fresh_in or cached or out):
            continue
        w = weights.get(r["id"]) or {}
        if not w:
            d = day_of(r["time_updated"]) or day_of(r["time_created"])
            if d:
                w = {d: 1.0}
        if not w:
            continue
        model = "unknown"
        try:
            mdl = json.loads(r["model"] or "{}")
            model = mdl.get("id") or mdl.get("modelID") or "unknown"
        except Exception:
            pass
        info["sessions"] += 1
        for day, v in split_by_messages(fresh_in, w).items():
            bucket.add(day, "opencode", model, fresh=v)
        for day, v in split_by_messages(cached, w).items():
            bucket.add(day, "opencode", model, cached=v)
        for day, v in split_by_messages(out, w).items():
            bucket.add(day, "opencode", model, out=v)
        for day, v in split_by_messages(reason, w).items():
            bucket.add(day, "opencode", model, reasoning=v)
        last = day_of(r["time_updated"]) or max(w)
        bucket.add(last, "opencode", model, sessions=1)
    con.close()
    info["detail"] = f"{info['sessions']} 个会话"
    return info


# ---------------------------------------------------------------- workbuddy
def collect_workbuddy(bucket: Bucket) -> dict:
    """WorkBuddy 桌面/CLI：projects/**/*.jsonl 里每条消息的 providerData.usage。"""
    info = {"id": "workbuddy", "label": "WorkBuddy", "sessions": 0, "detail": ""}
    base = HOME / ".workbuddy" / "projects"
    if not base.exists():
        info["detail"] = "未找到 ~/.workbuddy/projects"
        return info
    files = glob.glob(str(base / "**" / "*.jsonl"), recursive=True)
    seen: set[str] = set()
    calls = 0
    with_usage_files = 0
    for fp in files:
        touched = False
        try:
            for line in open(fp, "r", encoding="utf-8", errors="replace"):
                if '"usage"' not in line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                pd = rec.get("providerData") or {}
                u = pd.get("usage") or {}
                if not u:
                    continue
                mid = rec.get("id") or pd.get("messageId") or ""
                if mid and mid in seen:
                    continue
                if mid:
                    seen.add(mid)
                day = day_of(rec.get("timestamp"))
                if not day:
                    continue
                inp = int(u.get("inputTokens") or 0)
                cached = 0
                det = u.get("inputTokensDetails")
                if isinstance(det, list) and det:
                    cached = int((det[0] or {}).get("cached_tokens") or 0)
                reason = 0
                odet = u.get("outputTokensDetails")
                if isinstance(odet, list) and odet:
                    reason = int((odet[0] or {}).get("reasoning_tokens") or 0)
                bucket.add(day, "workbuddy", pd.get("model") or "unknown",
                           fresh=max(inp - cached, 0), cached=cached,
                           out=int(u.get("outputTokens") or 0),
                           reasoning=reason, calls=int(u.get("requests") or 1))
                calls += 1
                touched = True
        except Exception:
            continue
        if touched:
            with_usage_files += 1
    info["sessions"] = with_usage_files
    info["detail"] = f"{with_usage_files} 个会话 / {calls} 次调用"
    return info


# ---------------------------------------------------------------- dsh
DSH_SNAPSHOT = Path(__file__).resolve().parent / "dsh-snapshot.json"


def _dsh_from_snapshot(bucket: Bucket, info: dict) -> dict:
    """dsh 已不在本机时，用仓库里冻结的最后一份账本兜住历史，避免整块历史凭空消失。"""
    if not DSH_SNAPSHOT.exists():
        info["detail"] = "未找到 usage.json，也没有历史快照"
        return info
    try:
        snap = json.loads(DSH_SNAPSHOT.read_text(encoding="utf-8"))
    except Exception as exc:
        info["detail"] = f"历史快照解析失败：{exc}"
        return info
    rows = snap.get("rows") or []
    days_seen: set[str] = set()
    for r in rows:
        day = r.get("date")
        if not day:
            continue
        bucket.add(day, "dsh", r.get("model") or "unknown",
                   fresh=r.get("fresh", 0), cached=r.get("cached", 0), out=r.get("out", 0),
                   reasoning=r.get("reasoning", 0), calls=r.get("calls", 0))
        days_seen.add(day)
    info["sessions"] = int(snap.get("sessions") or 0)
    info["label"] = "DSH（快照）"
    info["frozen"] = True
    info["detail"] = (f"{info['sessions']} 个会话 / {len(days_seen)} 天"
                      f"（本地账本已不存在，沿用 {snap.get('frozen_at', '')[:10]} 的快照）")
    return info


def collect_dsh(bucket: Bucket) -> dict:
    """DSH：~/.dsh/dsh-claude-style/usage.json 是 dsh 自己算好的
    {session: {days: {YYYY-MM-DD: {m: {model: [input, output, cacheRead, cacheWrite, calls]}}}}}。
    会话是 zstd 的 jsonl，自己解压没有收益；这份缓存由 dsh 维护，缺当天的数据。
    该文件不存在时退回 tools/dsh-snapshot.json（冻结的最后一份账本）。"""
    info = {"id": "dsh", "label": "DSH", "sessions": 0, "detail": ""}
    p = HOME / ".dsh" / "dsh-claude-style" / "usage.json"
    if not p.exists():
        return _dsh_from_snapshot(bucket, info)
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except Exception as exc:
        info["detail"] = f"usage.json 解析失败：{exc}"
        return info
    days_seen: set[str] = set()
    for sid, sess in (data.get("sessions") or {}).items():
        used = False
        for day, v in (sess.get("days") or {}).items():
            for model, arr in (v.get("m") or {}).items():
                if not isinstance(arr, list) or len(arr) < 3:
                    continue
                inp, out, cached = int(arr[0] or 0), int(arr[1] or 0), int(arr[2] or 0)
                calls = int(arr[4]) if len(arr) > 4 else 0
                if not (inp or out or cached):
                    continue
                bucket.add(day, "dsh", model or "unknown", fresh=inp, cached=cached,
                           out=out, calls=calls)
                days_seen.add(day)
                used = True
        if used:
            info["sessions"] += 1
    info["detail"] = f"{info['sessions']} 个会话 / {len(days_seen)} 天（dsh 自带缓存）"
    return info


# ---------------------------------------------------------------- zcode
def collect_zcode(bucket: Bucket) -> dict:
    """ZCode：~/.zcode/cli/db/db.sqlite 的 model_usage，逐次模型调用一条，
    自带 started_at（毫秒）。input_tokens 含缓存读取（provider_total = input + output），
    故 fresh = input - cache_read。"""
    info = {"id": "zcode", "label": "ZCode", "sessions": 0, "detail": ""}
    base = Path(os.environ.get("ZCODE_HOME") or (HOME / ".zcode"))
    db = base / "cli" / "db" / "db.sqlite"
    if not db.exists():
        info["detail"] = "未找到 zcode db.sqlite"
        return info
    try:
        con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True, timeout=15)
        con.row_factory = sqlite3.Row
        rows = con.execute(
            "SELECT session_id, model_id, input_tokens, output_tokens, reasoning_tokens, "
            "cache_read_input_tokens, started_at FROM model_usage "
            "WHERE (input_tokens + output_tokens + cache_read_input_tokens) > 0"
        ).fetchall()
    except sqlite3.Error as exc:
        info["detail"] = f"db 不可读：{exc}"
        return info
    sessions: set[str] = set()
    calls = 0
    for r in rows:
        day = day_of(r["started_at"])
        if not day:
            continue
        inp = int(r["input_tokens"] or 0)
        cached = int(r["cache_read_input_tokens"] or 0)
        if not (inp or cached or r["output_tokens"]):
            continue
        bucket.add(day, "zcode", r["model_id"] or "unknown",
                   fresh=max(inp - cached, 0), cached=cached,
                   out=int(r["output_tokens"] or 0),
                   reasoning=int(r["reasoning_tokens"] or 0), calls=1)
        calls += 1
        if r["session_id"]:
            sessions.add(r["session_id"])
    con.close()
    info["sessions"] = len(sessions)
    info["detail"] = f"{len(sessions)} 个会话 / {calls} 次调用"
    return info


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(OUT_DEFAULT))
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    bucket = Bucket()
    sources = []
    for fn in (collect_hermes, collect_codex, collect_opencode, collect_workbuddy,
               collect_zcode, collect_dsh):
        try:
            sources.append(fn(bucket))
        except Exception as exc:  # 单个来源失败不影响整体
            sources.append({"id": fn.__name__, "label": fn.__name__, "detail": f"采集失败：{exc}",
                            "sessions": 0})

    rows = sorted(bucket.rows.values(), key=lambda r: (r["date"], r["harness"], r["model"]))
    for r in rows:
        r["total"] = r["fresh"] + r["cached"] + r["out"]

    days = sorted({r["date"] for r in rows})
    harnesses = sorted({r["harness"] for r in rows})
    daily = defaultdict(lambda: defaultdict(lambda: {"fresh": 0, "cached": 0, "out": 0, "total": 0, "calls": 0}))
    for r in rows:
        cell = daily[r["date"]][r["harness"]]
        for k in ("fresh", "cached", "out", "total", "calls"):
            cell[k] += r[k]

    payload = {
        "generated_at": dt.datetime.now(TZ).isoformat(timespec="seconds"),
        "tz": "Asia/Shanghai",
        "sources": sources,
        "harnesses": harnesses,
        "days": days,
        "daily": {d: dict(v) for d, v in sorted(daily.items())},
        "rows": rows,
    }
    out = Path(args.out)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=None, separators=(",", ":")) + "\n",
                   encoding="utf-8")
    # 站点用 <script src> 读（file:// 预览也能用，和 entries.js 一个套路）
    js_out = out.with_suffix(".js")
    js_out.write_text("// Generated by tools/token_usage.py; do not edit by hand.\nwindow.TOKEN_USAGE = "
                      + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
                      + ";\n", encoding="utf-8")
    if not args.quiet:
        tday = dt.datetime.now(TZ).date().isoformat()
        today_total = sum(v["total"] for v in payload["daily"].get(tday, {}).values())
        grand = sum(r["total"] for r in rows)
        print(f"写出 {out}  {out.stat().st_size/1024:.1f}KB")
        print(f"来源: " + ", ".join(f"{s['label']}({s['detail']})" for s in sources))
        print(f"覆盖 {len(days)} 天（{days[0] if days else '-'} ~ {days[-1] if days else '-'}），"
              f"累计 {grand:,} tokens，今天 {today_total:,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
