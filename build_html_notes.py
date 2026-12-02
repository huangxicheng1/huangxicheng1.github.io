#!/usr/bin/env python3
"""扫描仓库根目录的独立 HTML 图文页，生成 html-notes.js（window.HTML_NOTES）。

放进仓库根目录，和 build.py 并排。两种用法：

  1) 单独跑：python build-html-notes.py
  2) 在 build.py 的 main() 里加两行，让它跟着 entries.js 一起生成：
         from build_html_notes import build_html_notes
         build_html_notes()

数据来源优先级：
  title    <meta name="note-title">   > 正文 <h1>   > <title> 第一段   > 文件名
  category <meta name="note-category">（没写就归到「图文笔记」）
  desc     <meta name="description">  > 正文第一段 <p>
  tags     <meta name="note-tags">    逗号分隔
  date     <meta name="note-date">    > git 最后一次提交日期   > 文件修改时间
"""
from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# 站点自己的页面不算图文笔记
EXCLUDE = {
    "index", "notes", "entry", "calendar", "admin", "404", "html-notes",
}

DEFAULT_CATEGORY = "图文笔记"

_TAG = re.compile(r"<[^>]+>")
_H1 = re.compile(r"<h1[^>]*>(.*?)</h1>", re.S | re.I)
_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.S | re.I)
_PARA = re.compile(r"<p[^>]*>(.*?)</p>", re.S | re.I)


def _meta(name: str) -> re.Pattern[str]:
    return re.compile(
        r'<meta[^>]+name=["\']%s["\'][^>]+content=["\'](.*?)["\']' % re.escape(name),
        re.S | re.I,
    )


def _clean(text: str) -> str:
    text = _TAG.sub("", text or "")
    return re.sub(r"\s+", " ", text).strip()


def _first(html: str, patterns) -> str:
    for rx in patterns:
        m = rx.search(html)
        if m:
            value = _clean(m.group(1))
            if value:
                return value
    return ""


def _git_date(path: Path) -> str:
    try:
        out = subprocess.run(
            ["git", "log", "-1", "--format=%ad", "--date=short", "--", path.name],
            cwd=ROOT, capture_output=True, text=True, timeout=20,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""
    return out if re.fullmatch(r"\d{4}-\d{2}-\d{2}", out) else ""


def _git_usable() -> bool:
    """浅克隆里 git log 只能看到 tip，每个文件都会返回同一个日期。

    那种日期不是「这篇什么时候写的」，用它不如直接标今天，至少不会误导成
    所有笔记都是同一天发布的。CI 里做好 fetch-depth: 0，这里就自然走 git。
    """
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--is-shallow-repository"],
            cwd=ROOT, capture_output=True, text=True, timeout=20,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return False
    return out == "false"


def _entry(path: Path, use_git: bool) -> dict:
    html = path.read_text(encoding="utf-8", errors="ignore")

    title = _first(html, [_meta("note-title"), _H1, _TITLE])
    if not title:
        title = path.stem.replace("-", " ")
    elif not _meta("note-title").search(html) and not _H1.search(html):
        # <title> 常写成「标题 · 站点名」，只留第一段
        title = re.split(r"\s*[·|–—-]\s*", title)[0] or title

    desc = _first(html, [_meta("description"), _PARA])
    category = _first(html, [_meta("note-category")]) or DEFAULT_CATEGORY
    tags_raw = _first(html, [_meta("note-tags")])
    tags = [t.strip() for t in re.split(r"[,，]", tags_raw) if t.strip()]

    date = _first(html, [_meta("note-date")]) or (_git_date(path) if use_git else "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date or ""):
        date = time.strftime("%Y-%m-%d", time.localtime(path.stat().st_mtime))

    entry = {"file": path.name, "title": title, "category": category, "date": date, "desc": desc}
    if tags:
        entry["tags"] = tags
    return entry


def _load_overrides() -> dict:
    """可选：html-notes.meta.json 里按文件名覆盖 title / category / desc / tags / date。"""
    path = ROOT / "html-notes.meta.json"
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"html-notes.meta.json 读不了，已忽略：{exc}")
        return {}
    return data if isinstance(data, dict) else {}


# ── 加密图文笔记（vault 里的 locked 条目）────────────────────────────────
# 这些笔记的正文是密文，构建时拿不到、也不该拿到明文。这里只从 vault/enc.js
# 的公开元数据（标题/日期/分类/摘要/标签）生成卡片，点开跳到 entry.html?id=…
# 再输口令。所以卡片有锁标记、没有 iframe 缩略。

_SECRET = re.compile(r"window\.SECRET_NOTES\s*=\s*(\{.*\})", re.S)


def _load_vault_html_notes() -> list[dict]:
    path = ROOT / "vault" / "enc.js"
    if not path.is_file():
        return []
    try:
        raw = path.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        print(f"vault/enc.js 读不了，已忽略加密笔记：{exc}")
        return []
    m = _SECRET.search(raw)
    if not m:
        print("vault/enc.js 里没找到 window.SECRET_NOTES，已忽略加密笔记")
        return []
    try:
        data = json.loads(m.group(1))
    except ValueError as exc:
        print(f"vault/enc.js 的元数据解析失败，已忽略加密笔记：{exc}")
        return []

    items = []
    for note in data.get("meta") or []:
        # 只收「正文是整份 HTML」的那些；markdown 笔记留在文字笔记库，不重复出现
        if note.get("format") != "html":
            continue
        if not note.get("id"):
            continue
        items.append({
            "file": "",
            "id": note["id"],
            "locked": True,
            "title": note.get("title") or note["id"],
            "category": note.get("category") or DEFAULT_CATEGORY,
            "date": note.get("date") or "",
            "desc": note.get("summary") or "",
            "tags": note.get("tags") or [],
        })
    return items


def build_html_notes() -> list[dict]:
    overrides = _load_overrides()
    use_git = _git_usable()
    if not use_git:
        print("提示：当前是浅克隆或没有 git，日期改用文件修改时间（CI 里用 fetch-depth: 0 可恢复）。")
    items = [
        _entry(p, use_git)
        for p in sorted(ROOT.glob("*.html"))
        if p.stem not in EXCLUDE
    ]
    for item in items:
        patch = overrides.get(item["file"])
        if isinstance(patch, dict):
            for key in ("title", "category", "desc", "date", "tags"):
                if patch.get(key):
                    item[key] = patch[key]
    items.extend(_load_vault_html_notes())
    items.sort(key=lambda e: (e["date"], e.get("file") or e.get("id") or ""), reverse=True)

    target = ROOT / "html-notes.js"
    body = json.dumps(items, ensure_ascii=False, indent=2)
    target.write_text(
        "// Generated from root *.html by build-html-notes.py; do not edit by hand.\n"
        "// 每篇图文页可在自己的 <head> 里声明 meta name=\"note-*\"，构建时抓取。\n"
        "// 末尾那些 locked:true 的是 vault 里的加密图文笔记，只带元数据、点开要口令。\n"
        f"window.HTML_NOTES = {body};\n",
        encoding="utf-8",
    )
    open_items = [x for x in items if not x.get("locked")]
    locked_items = [x for x in items if x.get("locked")]
    print(f"html-notes.js: {len(items)} 篇图文页（公开 {len(open_items)} + 加密 {len(locked_items)}）")
    for item in items:
        mark = "[锁定]" if item.get("locked") else "      "
        where = item.get("file") or item.get("id")
        print(f"  {mark} {item['date']}  {item['category']:<6}  {where}")
    return items


if __name__ == "__main__":
    build_html_notes()
