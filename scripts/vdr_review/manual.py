"""The user manual: one text, as a page inside the tool, a page on the site and Markdown for programs.

Each language has its GUIDE*.md with its FORMATS*.md as an appendix. Only the Markdown those files use is
understood. Anything else raises, so a page never goes out half-converted.

Pictures are on the site only: manual_pictures.py makes them from the synthetic sample for every release. The page
inside the tool leaves them out, since it loads nothing from anywhere, and links to the one with pictures.
"""
from __future__ import annotations

import html
import posixpath
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
FOLDER = "scripts/vdr_review"
# Keep the original unsuffixed Chinese URLs and the .zh.png names of their pictures.
SUFFIXES = {"zh": "", "en": ".en", "ja": ".ja", "zh-CN": ".zh-CN"}
LANGUAGES = tuple(SUFFIXES)
GUIDES = {key: f"GUIDE{suffix}.md" for key, suffix in SUFFIXES.items()}
FORMATS = {key: f"FORMATS{suffix}.md" for key, suffix in SUFFIXES.items()}
PAGES = {key: f"manual{suffix}.html" for key, suffix in SUFFIXES.items()}
MARKDOWN = {name: f"{stem}{SUFFIXES[key]}.md" for sources, stem in ((GUIDES, "manual"), (FORMATS, "formats"))
            for key, name in sources.items()}
INDEX = "llms.txt"
PICTURES = ("start", "typing", "playbar", "events", "conning", "clip", "video", "overview", "layout")
PICTURE_FOLDER = "manual"
PICTURE_SITE = "https://newqqo.github.io/vdr-review/"  # written in the source files, so GitHub shows the pictures too
SITE_FILES = {*PAGES.values(), *MARKDOWN.values(), INDEX}
WORDS = {
    "zh": {"lang": "zh-Hant", "name": "繁體中文", "title": "VDR 核聽工具 操作手冊", "version": "版本", "contents": "目錄", "appendix": "附錄：",
           "pictures": "線上附圖版", "quick": "一頁速查", "full": "完整手冊", "product": "VDR 核聽工具"},
    "en": {"lang": "en", "name": "English", "title": "VDR Audio Review user manual", "version": "Version", "contents": "Contents", "appendix": "Appendix: ",
           "pictures": "Online, with pictures", "quick": "Quick guide", "full": "Full manual", "product": "VDR Audio Review"},
    "ja": {"lang": "ja", "name": "日本語", "title": "VDR 音声確認ツール 操作マニュアル", "version": "バージョン", "contents": "目次", "appendix": "付録：",
           "pictures": "図解付きオンライン版", "quick": "クイックガイド", "full": "操作マニュアル", "product": "VDR 音声確認ツール"},
    "zh-CN": {"lang": "zh-Hans", "name": "简体中文", "title": "VDR 核听工具 操作手册", "version": "版本", "contents": "目录", "appendix": "附录：",
              "pictures": "在线图文版", "quick": "一页速查", "full": "完整手册", "product": "VDR 核听工具"},
}
INLINE = re.compile(r"`([^`]+)`|\*\*(.+?)\*\*|\[([^\[\]]+)\]\(([^()\s]+)\)|<(https?://[^\s<>]+)>")
PICTURE = re.compile(r"!\[([^\[\]]+)\]\(" + re.escape(f"{PICTURE_SITE}{PICTURE_FOLDER}/")
                     + r"([a-z]+)\.(" + "|".join(map(re.escape, LANGUAGES)) + r")\.png\)")
LINK = re.compile(r"(\]\()([^()\s]+)(\))")
UNSUPPORTED = re.compile(r"\s|>|```|~~~|[*+] |#{5,}|#+[^# ]|-{3,}$|={3,}$|!\[|<(?!https?://)|\d+\) ")

STYLE = """
:root{color-scheme:light dark;--bg:#fff;--fg:#1d2b33;--dim:#566873;--line:#d5dee3;--soft:#f2f6f8;--acc:#0b6a84}
@media (prefers-color-scheme:dark){:root{--bg:#11191e;--fg:#dbe5ea;--dim:#9db0ba;--line:#2f3f48;--soft:#1a252b;--acc:#6cc6de}}
*{box-sizing:border-box}
html{scroll-padding-top:12px}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.7 "Segoe UI","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}
a{color:var(--acc)}
.page{display:grid;grid-template-columns:260px minmax(0,1fr);max-width:1180px;margin:auto}
nav{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:20px 12px 20px 20px;font-size:14px;line-height:1.5;border-right:1px solid var(--line)}
nav ul{list-style:none;margin:0;padding:0}
nav ul ul{padding-left:14px}
nav a{display:block;padding:3px 0;text-decoration:none}
nav a:hover{text-decoration:underline}
nav ul ul a{color:var(--dim)}
main{padding:20px 32px 80px;min-width:0;overflow-wrap:break-word}
header,.actions{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
.actions a{padding:6px 14px;border:1px solid var(--acc);border-radius:6px;font-weight:600;text-decoration:none}
.actions a:hover,.actions a:focus-visible{background:var(--soft);text-decoration:underline}
.toc,.quick-only,.paper{display:none}
.page:target{display:block;max-width:880px}
.page:target :is(nav,.intro,.reference,.full-only,.toc){display:none}
.page:target .quick-only{display:inline-block}
.start h2{margin-top:20px;border-color:var(--acc)}
.start ol{padding-left:1.6em}
.start ol li::marker{font-weight:700;color:var(--acc)}
.start ul{list-style:none;padding:0;margin:18px 0}
.start ul li{border-top:1px solid var(--line);padding-top:9px;margin:9px 0}
.start p{background:var(--soft);padding:10px 14px;border-left:3px solid var(--acc)}
.edition{color:var(--dim);font-size:14px}
figure{margin:16px 0}
figure img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:6px}
figcaption{color:var(--dim);font-size:14px;margin-top:4px}
h1{font-size:28px;line-height:1.3;margin:0 0 4px}
h2{font-size:22px;margin:44px 0 8px;padding-top:12px;border-top:1px solid var(--line)}
h3{font-size:18px;margin:28px 0 6px}
h4{font-size:16px;margin:22px 0 4px}
p,ul,ol{margin:8px 0}
li{margin:5px 0}
code{font:0.9em Consolas,ui-monospace,monospace;background:var(--soft);padding:1px 4px;border-radius:3px;overflow-wrap:anywhere}
.table{overflow-x:auto;margin:12px 0}
table{border-collapse:collapse;min-width:min(100%,480px)}
th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
th{background:var(--soft)}
@media (max-width:820px){
  .page{display:block}.toc{display:block}nav:not(:target){display:none}
  nav{position:static;max-height:none;border-right:0;border-bottom:1px solid var(--line);padding:16px 20px}
  main{padding:16px 20px 60px}h1{font-size:24px}
}
@media print{
  :root{color-scheme:light;--bg:white;--fg:black;--acc:#06465b;--dim:#333;--line:#bbb;--soft:#f5f5f5}
  nav,.actions,.edition span,.page:target .edition .quick-only{display:none}.page{display:block}main{padding:0}
  h2,h3,h4{break-after:avoid}tr,li{break-inside:avoid}body{font-size:11pt;line-height:1.45}
  .page:target .start{font-size:11.5pt;line-height:1.5}
  html:lang(zh) .page:target .start{font-size:12pt;line-height:1.65}
  .page:target .start li{margin-block:9pt}
  .page:target .start a{color:inherit;text-decoration:none}
  .page:target .edition .paper{display:inline;color:inherit;text-decoration:none}
}
"""


def picture_file(name: str, language: str) -> str:
    return f"{name}.{language}.png"


def figure(line: str, pictures: bool) -> str:
    """A picture with its caption, opened at full size by a click; nothing on a page without pictures."""
    match = PICTURE.fullmatch(line)
    if not match or match[2] not in PICTURES:
        raise ValueError(f"not one of the pictures made for the manual: {line!r}")
    if not pictures:
        return ""
    caption, file = html.escape(match[1]), f"{PICTURE_FOLDER}/{picture_file(match[2], match[3])}"
    return f'<figure><a href="{file}"><img src="{file}" alt="{caption}" loading="lazy"></a><figcaption>{caption}</figcaption></figure>'


def slug(heading: str) -> str:
    """The anchor GitHub gives a heading, so one link works in the repository and on the page."""
    return re.sub(r"[^\w\- ]", "", re.sub(r"[`*]", "", heading).lower()).replace(" ", "-")


def repository_link(target: str, repo: str) -> str:
    path, _, part = target.partition("#")
    full = posixpath.normpath(posixpath.join(FOLDER, path))
    if full.startswith("../") or not (HERE.parents[1] / full).is_file():
        raise ValueError(f"the manual links to a missing file: {target}")
    return f"https://github.com/{repo}/blob/main/{full}" + ("#" + part if part else "")


def page_link(target: str, name: str, repo: str) -> str:
    """Where a link in one source file leads on the combined page."""
    path, _, part = target.partition("#")
    if target.startswith("https://"):
        return target
    language = next(key for key in LANGUAGES if name in (GUIDES[key], FORMATS[key]))
    if (path or name) == GUIDES[language]:
        return "#" + part
    if (path or name) == FORMATS[language]:
        return "#" + ("formats-" + part if part else "formats")
    return repository_link(target, repo)


def inline(text: str, link) -> str:
    out, at = [], 0
    for match in INLINE.finditer(text):
        out.append(html.escape(text[at:match.start()], quote=False))
        code, bold, label, target, url = match.groups()
        if code:
            out.append("<code>" + html.escape(code, quote=False) + "</code>")
        elif bold:
            out.append("<strong>" + inline(bold, link) + "</strong>")
        else:
            where = url or link(target)
            away = "" if where.startswith("#") else ' target="_blank" rel="noopener noreferrer"'
            out.append(f'<a href="{html.escape(where)}"{away}>' + (html.escape(url, quote=False) if url else inline(label, link)) + "</a>")
        at = match.end()
    rest = html.escape(text[at:], quote=False)
    if "`" in "".join(re.sub(r"<code>.*?</code>", "", part) for part in out) + rest or "**" in rest:
        raise ValueError(f"unfinished code or bold text: {text!r}")
    return "".join(out) + rest


def table(rows: list[str], link) -> str:
    cells = [[cell.strip() for cell in row.strip().strip("|").split("|")] for row in rows]
    if len(cells) < 3 or any(not re.fullmatch(r"-{3,}", cell) for cell in cells[1]) or len({len(row) for row in cells}) != 1:
        raise ValueError(f"unsupported table: {rows[0]!r}")
    def line(row, tag):
        return "<tr>" + "".join(f"<{tag}>{inline(cell, link)}</{tag}>" for cell in row) + "</tr>"
    return ('<div class="table"><table><thead>' + line(cells[0], "th") + "</thead><tbody>"
            + "\n".join(line(row, "td") for row in cells[2:]) + "</tbody></table></div>")


def render(markdown: str, link, prefix: str = "", deeper: int = 0, pictures: bool = False) -> tuple[str, list[tuple[int, str, str]]]:
    """HTML of one source file and its headings as (level, anchor, HTML of the text)."""
    out, headings, lines, i = [], [], markdown.splitlines(), 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        heading = re.fullmatch(r"(#{1,4}) (.+)", line)
        if heading:
            level, text = len(heading[1]) + deeper, inline(heading[2], link)
            anchor = prefix + slug(heading[2]) if len(heading[1]) > 1 else (prefix.rstrip("-") or slug(heading[2]))
            if anchor in {known for _, known, _ in headings}:
                raise ValueError(f"two headings share the anchor {anchor!r}")
            headings.append((level, anchor, text))
            out.append(f'<h{level} id="{html.escape(anchor)}">{text}</h{level}>')
            i += 1
            continue
        if line.startswith("!["):
            if i + 1 < len(lines) and lines[i + 1].strip():
                raise ValueError(f"line {i + 2}: a picture needs an empty line after it: {lines[i + 1]!r}")
            out += filter(None, [figure(line, pictures)])
            i += 1
            continue
        kind = "table" if line.startswith("|") else "ul" if line.startswith("- ") else "ol" if re.match(r"\d+\. ", line) else "p"
        if kind == "p" and UNSUPPORTED.match(line):
            raise ValueError(f"line {i + 1}: unsupported Markdown: {line!r}")
        belongs = {"table": r"\|", "ul": r"- ", "ol": r"\d+\. ", "p": r"(?!\||- |\d+\. |#|!\[)\S"}[kind]
        block = []
        while i < len(lines) and re.match(belongs, lines[i]):
            block.append(lines[i])
            i += 1
        if i < len(lines) and lines[i].strip() and not lines[i].startswith("#"):
            raise ValueError(f"line {i + 1}: a new block needs an empty line before it: {lines[i]!r}")
        if kind == "table":
            out.append(table(block, link))
        elif kind == "p":
            out.append("<p>" + "\n".join(inline(text, link) for text in block) + "</p>")
        else:
            items = "\n".join("<li>" + inline(re.sub(r"^(?:-|\d+\.) ", "", text), link) + "</li>" for text in block)
            out.append(f"<{kind}>\n{items}\n</{kind}>")
    return "\n".join(out), headings


def translations(name: str, site: str = "") -> str:
    """The corresponding chapters or format notes in the other languages, in the repository or on Pages."""
    sources = GUIDES if name in GUIDES.values() else FORMATS
    return " · ".join(f"[{WORDS[key]['name']}]({site + MARKDOWN[path] if site else path})"
                      for key, path in sources.items() if path != name)


def source(name: str) -> tuple[str, str]:
    """Title and body of a source file, without its language links."""
    lines = (HERE / name).read_text(encoding="utf-8").splitlines()
    links = translations(name)
    if not lines[0].startswith("# ") or lines[2] != links:
        raise ValueError(f"{name} must start with its title and the language links: {links}")
    return lines[0][2:], "\n".join(lines[3:]).strip() + "\n"


def contents(headings: list[tuple[int, str, str]]) -> str:
    out, nested = [], False
    for level, anchor, text in headings:
        if level not in (2, 3):
            continue
        if level == 3 and not nested:
            out[-1] = out[-1].removesuffix("</li>") + "<ul>"
        elif level == 2 and nested:
            out.append("</ul></li>")
        nested = level == 3
        out.append(f'<li><a href="#{html.escape(anchor)}">{re.sub("<[^>]+>", "", text)}</a></li>')
    return "<ul>" + "\n".join(out) + ("</ul></li>" if nested else "") + "</ul>"


def page(language: str, version: str, repo: str | None, site: str | None, pictures: bool = False) -> str:
    """One self-contained page: no scripts, nothing loaded from anywhere but the pictures beside it, when asked for."""
    words, repo_name = WORDS[language], repo or "newqqo/vdr-review"
    guide, formats = GUIDES[language], FORMATS[language]
    title, body = source(guide)
    text, headings = render(body, lambda target: page_link(target, guide, repo_name), pictures=pictures)
    # The first section doubles as the printable quick guide. A chapter link leaves #quick and shows the full text.
    if [level for level, _, _ in headings[:2]] != [2, 3]:
        raise ValueError(f"{guide}: start with a quick guide (##) followed by the question index (###)")
    start, end = text.index("<h2 "), text.index("<h3 ")
    intro, quick, rest = text[:start], text[start:end], text[end:]
    appendix, notes = source(formats)
    more, extra = render(f"# {words['appendix']}{appendix}\n\n{notes}", lambda target: page_link(target, formats, repo_name), "formats-", 1)
    anchors = {anchor for _, anchor, _ in headings + extra}
    if len(anchors) != len(headings) + len(extra):
        raise ValueError("the guide and the format notes share an anchor")
    if anchors & {"quick", "full", "toc"}:
        raise ValueError(f"{guide}: heading conflicts with manual navigation")
    for target in re.findall(r'href="#([^"]*)"', text + more):
        if html.unescape(target) not in anchors:
            raise ValueError(f"{guide}: no heading for the link #{html.unescape(target)}")
    edition = f"{words['version']} {html.escape(version)}"
    if site:
        away = 'target="_blank" rel="noopener noreferrer"'
        edition += f'<a class="paper" href="{site}{PAGES[language]}#full" {away}> · {words["full"]} · {site}{PAGES[language]}</a>'
        edition += '<span class="full-only">'
        if not pictures:
            edition += f' · <a href="{site}{PAGES[language]}" {away}>{words["pictures"]}</a>'
        others = [key for key in LANGUAGES if key != language]

        def languages(fragment: str) -> str:
            base = "" if pictures else site
            return "".join(f' · <a href="{base}{PAGES[k]}{fragment}" lang="{WORDS[k]["lang"]}" hreflang="{WORDS[k]["lang"]}" {away}>{WORDS[k]["name"]}</a>'
                           for k in others)

        edition += languages("")
        edition += f' · <a href="{site}{MARKDOWN[guide]}" {away}>Markdown</a> · <a href="{site}{INDEX}" {away}>{INDEX}</a></span>'
        if pictures:
            edition += f'<span class="quick-only">{languages("#quick")}</span>'
    return (f'<!DOCTYPE html>\n<html lang="{words["lang"]}"><head><meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' + ("img-src 'self'; " if pictures else "") + 'style-src \'unsafe-inline\'">\n'
            f'<title>{html.escape(words["title"])}</title>\n<style>{STYLE}</style></head><body id="full"><div class="page" id="quick">\n'
            f'<nav id="toc" aria-label="{words["contents"]}">{contents(headings + extra)}</nav>\n'
            f'<main><header><h1><span class="full-only">{html.escape(title)}</span>'
            f'<span class="quick-only">{words["product"]} · {words["quick"]}</span></h1>'
            f'<div class="actions"><a class="toc" href="#toc">{words["contents"]}</a>'
            f'<a class="full-only" href="#quick">{words["quick"]}</a><a class="quick-only" href="#full">{words["full"]}</a></div></header>\n'
            f'<p class="edition">{edition}</p>\n<div class="intro">{intro}</div>\n<section class="start">{quick}</section>\n'
            f'<div class="reference">{rest}\n{more}\n</div></main></div></body></html>\n')


def markdown_file(name: str, version: str, repo: str, site: str) -> str:
    """The same text for programs, with links that work outside the repository."""
    language = next(key for key in LANGUAGES if name in (GUIDES[key], FORMATS[key]))

    def replace(match):
        target = match[2]
        path, _, part = target.partition("#")
        if target.startswith(f"{PICTURE_SITE}{PICTURE_FOLDER}/"):
            return match[1] + site + target[len(PICTURE_SITE):] + match[3]
        if target.startswith("https://") or not path:
            return match[0]
        where = site + MARKDOWN[path] + ("#" + part if part else "") if path in MARKDOWN else repository_link(target, repo)
        return match[1] + where + match[3]
    title, body = source(name)
    return (f"# {title}\n\n{WORDS[language]['title']} · {WORDS[language]['version']} {version} · "
            f"{translations(name, site)} · [HTML]({site}{PAGES[language]})\n\n" + LINK.sub(replace, body))


def index(version: str, repo: str, site: str) -> str:
    """llms.txt: what the tool is, what an agent should read, and the limits it has to respect."""
    code = f"https://github.com/{repo}/blob/main/"
    lesson = "https://github.com/newqqo/vdr-review/releases/download/v1.68.2/"
    anchor = lambda name: f"{site}{MARKDOWN['GUIDE.en.md']}#{name}"  # noqa: E731
    editions = []
    for key in LANGUAGES:
        guide, formats = GUIDES[key], FORMATS[key]
        editions.append(f"- {WORDS[key]['name']} · [{WORDS[key]['quick']}]({site}{PAGES[key]}#quick) · "
                        f"[{source(guide)[0]}]({site}{MARKDOWN[guide]}) · [{source(formats)[0]}]({site}{MARKDOWN[formats]})")
    edition_links = "\n".join(editions)
    return f"""# VDR Audio Review (VDR 核聽工具)

> A single offline HTML page for reviewing voyage data recorder (VDR) exports: audio, transcript, AIS tracks, radar and ECDIS screens, and instrument data. Version {version}. Interface in Traditional Chinese, English, Japanese and Simplified Chinese.

It runs only in Chrome or Edge, needs no installation, and uploads nothing. It has no command line, API or server: a person opens a recording in the browser, and programs work on the files the person exports. Recordings and transcripts are case data, so ask whoever has authority over them before sending any of them to an online service.

## Reviewing exported files

Read authorized files only. Use the .vdr.json case file for line status. A subtitle can lack a number and srt_source_ref 0 is a valid source. Check pending timing and readback flags separately. A speaker that equals srt_speaker_group is the number of a transcription tool, not a person anybody has identified. An edit alone does not establish that a person listened. Keep uncertain content marked for human review.

- [Contents of the exports]({anchor('contents-of-the-exports')}) covers file scope and includes sample instructions. See also [匯出檔的內容]({site}{MARKDOWN['GUIDE.md']}#匯出檔的內容), [出力ファイルの内容]({site}{MARKDOWN['GUIDE.ja.md']}#出力ファイルの内容) and [导出文件的内容]({site}{MARKDOWN['GUIDE.zh-CN.md']}#导出文件的内容).
- [Case file]({anchor('case-file-json')}) and [Identifying pending lines]({anchor('identifying-pending-lines')}) explain state, source references and review flags.
- [Converting times]({anchor('converting-times')}) explains how to map subtitles from a transcription WAV. Case start and end seconds already refer to the recording. Do not apply time_map again.
- [Rules for processing]({anchor('rules-for-processing')}) cover permissions, uncertainty and attribution.

## Helping an operator

Use the operator's interface language. Each edition has a printable quick guide, a full manual in Markdown and technical format notes.

{edition_links}

For a first case, offer the [English video]({lesson}VDR-first-case.en.mp4) or [Mandarin video]({lesson}VDR-first-case.zh-TW.mp4). The [English kit]({lesson}VDR-practice-kit.en.zip) and [Traditional Chinese kit]({lesson}VDR-practice-kit.zh-TW.zip) each include the video, tool v1.68.1 and seven lines of synthetic English dialogue. Extract the ZIP, open START.html and use DEMO_VDR. To resume from three lines, load that recording before opening the case in DAY1. RESULTS contains the finished transcript. The separate synthetic sample has no spoken words.

[Resume work]({anchor('picking-up-next-time')}), [prepare a transcription WAV]({anchor('starting-from-a-transcription-tool')}) or [review imported lines by ear]({anchor('confirming-imported-lines')}).

For two monitors, choose "Layout" → "[Second window]({anchor('second-window')})". By default, the map, radar/ECDIS and conning move together. "Pop out" moves only the radar/ECDIS panel.

## Formats

Read the format notes above for how each VDR export is read and what is inferred. Check the [validation report]({code}{FOLDER}/VALIDATION.md#validation-report-english) for what each format was compared with and what remains unverified.

## Tool

- [Online version]({site}): opens in the browser; recordings stay on the computer
- [Offline version]({site}vdr-review.html): the same page as one file
- [Synthetic sample]({site}vdr-review-sample.zip): a two-minute made-up recording for trying the tool
- [Version file]({site}version.json): current version, size and SHA-256 of the offline page

## Optional

- [AGENTS.md]({code}AGENTS.md) contains instructions for contributors changing the software.
- [Source code](https://github.com/{repo}): MIT License
- [Architecture]({code}{FOLDER}/ARCHITECTURE.md): how the page is built and where a new format plugs in
"""


def site_files(version: str, repo: str, site: str) -> dict[str, str]:
    return {**{PAGES[key]: page(key, version, repo, site, pictures=True) for key in LANGUAGES},
            **{MARKDOWN[name]: markdown_file(name, version, repo, site) for name in MARKDOWN},
            INDEX: index(version, repo, site)}
