"""The user manual: one text, as a page inside the tool, a page on the site and Markdown for programs.

GUIDE.md and GUIDE.en.md are the source, with the format notes as an appendix. Only the Markdown those files use is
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
LANGUAGES = ("zh", "en")
GUIDES = {"zh": "GUIDE.md", "en": "GUIDE.en.md"}
FORMATS = {"zh": "FORMATS.md", "en": "FORMATS.en.md"}
PAGES = {"zh": "manual.html", "en": "manual.en.html"}
# Source file -> its name on the site.
MARKDOWN = {"GUIDE.md": "manual.md", "GUIDE.en.md": "manual.en.md", "FORMATS.md": "formats.md", "FORMATS.en.md": "formats.en.md"}
INDEX = "llms.txt"
PICTURES = ("start", "typing", "playbar", "events", "conning", "clip", "video", "overview", "layout")
PICTURE_FOLDER = "manual"
PICTURE_SITE = "https://newqqo.github.io/vdr-review/"  # written in the source files, so GitHub shows the pictures too
SITE_FILES = {*PAGES.values(), *MARKDOWN.values(), INDEX}
WORDS = {
    "zh": {"lang": "zh-Hant", "title": "VDR 核聽工具 操作手冊", "version": "版本", "contents": "目錄", "appendix": "附錄：", "other": "English", "pictures": "線上附圖版"},
    "en": {"lang": "en", "title": "VDR Audio Review user manual", "version": "Version", "contents": "Contents", "appendix": "Appendix: ", "other": "繁體中文", "pictures": "Online, with pictures"},
}
INLINE = re.compile(r"`([^`]+)`|\*\*(.+?)\*\*|\[([^\[\]]+)\]\(([^()\s]+)\)|<(https?://[^\s<>]+)>")
PICTURE = re.compile(r"!\[([^\[\]]+)\]\(" + re.escape(f"{PICTURE_SITE}{PICTURE_FOLDER}/") + r"([a-z]+)\.(zh|en)\.png\)")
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
@media (max-width:820px){.page{display:block}nav{position:static;max-height:none;border-right:0;border-bottom:1px solid var(--line);padding:16px 20px}main{padding:16px 20px 60px}}
@media print{nav{display:none}.page{display:block}h2,h3,h4{break-after:avoid}tr,li{break-inside:avoid}body{font-size:11pt}}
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


def source(name: str) -> tuple[str, str]:
    """Title and body of a source file, without the line that links to the other language."""
    lines = (HERE / name).read_text(encoding="utf-8").splitlines()
    other = MARKDOWN_PAIR[name]
    if not lines[0].startswith("# ") or not re.fullmatch(r"\[[^\]]+\]\(" + re.escape(other) + r"\)", lines[2]):
        raise ValueError(f"{name} must start with its title and the link to {other}")
    return lines[0][2:], "\n".join(lines[3:]).strip() + "\n"


MARKDOWN_PAIR = {GUIDES["zh"]: GUIDES["en"], GUIDES["en"]: GUIDES["zh"], FORMATS["zh"]: FORMATS["en"], FORMATS["en"]: FORMATS["zh"]}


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
    appendix, notes = source(formats)
    more, extra = render(f"# {words['appendix']}{appendix}\n\n{notes}", lambda target: page_link(target, formats, repo_name), "formats-", 1)
    anchors = {anchor for _, anchor, _ in headings + extra}
    if len(anchors) != len(headings) + len(extra):
        raise ValueError("the guide and the format notes share an anchor")
    for target in re.findall(r'href="#([^"]*)"', text + more):
        if html.unescape(target) not in anchors:
            raise ValueError(f"{guide}: no heading for the link #{html.unescape(target)}")
    edition = f"{words['version']} {html.escape(version)}"
    if site:
        other = next(key for key in LANGUAGES if key != language)
        away = 'target="_blank" rel="noopener noreferrer"'
        if not pictures:
            edition += f' · <a href="{site}{PAGES[language]}" {away}>{words["pictures"]}</a>'
        edition += (f' · <a href="{site}{PAGES[other]}" {away}>{words["other"]}</a>'
                    f' · <a href="{site}{MARKDOWN[guide]}" {away}>Markdown</a> · <a href="{site}{INDEX}" {away}>{INDEX}</a>')
    return (f'<!DOCTYPE html>\n<html lang="{words["lang"]}"><head><meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' + ("img-src 'self'; " if pictures else "") + 'style-src \'unsafe-inline\'">\n'
            f'<title>{html.escape(words["title"])}</title>\n<style>{STYLE}</style></head><body><div class="page">\n'
            f'<nav aria-label="{words["contents"]}">{contents(headings + extra)}</nav>\n'
            f'<main><h1>{html.escape(title)}</h1>\n<p class="edition">{edition}</p>\n{text}\n{more}\n</main></div></body></html>\n')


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
    other = MARKDOWN[MARKDOWN_PAIR[name]]
    return (f"# {title}\n\n{WORDS[language]['title']} · {WORDS[language]['version']} {version} · "
            f"[{WORDS[language]['other']}]({site}{other}) · [HTML]({site}{PAGES[language]})\n\n" + LINK.sub(replace, body))


def index(version: str, repo: str, site: str) -> str:
    """llms.txt: what the tool is, what an agent should read, and the limits it has to respect."""
    code = f"https://github.com/{repo}/blob/main/"
    anchor = lambda name: f"{site}{MARKDOWN['GUIDE.en.md']}#{name}"  # noqa: E731
    return f"""# VDR Audio Review (VDR 核聽工具)

> A single offline HTML page for reviewing voyage data recorder (VDR) exports: audio, transcript, AIS tracks, radar and ECDIS screens, and instrument data. Version {version}. Interface in Traditional Chinese, English, Japanese and Simplified Chinese.

It runs only in Chrome or Edge, needs no installation, and uploads nothing. It has no command line, API or server: a person opens a recording in the browser, and programs work on the files the person exports. Recordings and transcripts are case data, so ask whoever has authority over them before sending any of them to an online service.

## Manual

- [User manual]({site}{MARKDOWN['GUIDE.en.md']}): every screen, in English
- [操作手冊]({site}{MARKDOWN['GUIDE.md']}): the same manual in Traditional Chinese
- [Contents of the exports]({anchor('contents-of-the-exports')}): files, columns, JSON keys and how to convert times; start here to process an export
- [Rules for processing]({anchor('rules-for-processing')}): what may and may not be concluded from an export

## Formats

- [Format notes]({site}{MARKDOWN['FORMATS.en.md']}): how each VDR export is read, what is inferred, and the known limits
- [格式說明]({site}{MARKDOWN['FORMATS.md']}): the same notes in Traditional Chinese
- [Validation report]({code}{FOLDER}/VALIDATION.md#validation-report-english): what each format was compared with, and what has not been checked

## Tool

- [Online version]({site}): opens in the browser; recordings stay on the computer
- [Offline version]({site}vdr-review.html): the same page as one file
- [Synthetic sample]({site}vdr-review-sample.zip): a two-minute made-up recording for trying the tool
- [Version file]({site}version.json): current version, size and SHA-256 of the offline page

## Optional

- [Source code](https://github.com/{repo}): MIT License
- [Architecture]({code}{FOLDER}/ARCHITECTURE.md): how the page is built and where a new format plugs in
"""


def site_files(version: str, repo: str, site: str) -> dict[str, str]:
    return {**{PAGES[key]: page(key, version, repo, site, pictures=True) for key in LANGUAGES},
            **{MARKDOWN[name]: markdown_file(name, version, repo, site) for name in MARKDOWN},
            INDEX: index(version, repo, site)}
