"""The user manual: one Markdown source, shown in the tool, on the site and to programs."""
import json
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "scripts" / "vdr_review"
sys.path.insert(0, str(HERE))
import build as BUILD  # noqa: E402
import manual as MANUAL  # noqa: E402

REPO, SITE = "example/vdr-fixture", "https://example.github.io/vdr-fixture/"


def convert(markdown):
    return MANUAL.render(markdown, lambda target: target)[0]


def test_the_markdown_used_by_the_manual_becomes_html():
    assert convert("## A `b` & c") == '<h2 id="a-b--c">A <code>b</code> &amp; c</h2>'
    assert convert("One **two `x<y`** [three](#three)") == (
        '<p>One <strong>two <code>x&lt;y</code></strong> <a href="#three">three</a></p>')
    assert convert("- a\n- b") == "<ul>\n<li>a</li>\n<li>b</li>\n</ul>"
    assert convert("1. a\n2. b") == "<ol>\n<li>a</li>\n<li>b</li>\n</ol>"
    assert convert("| a | b |\n| --- | --- |\n| `c` | <d |") == (
        '<div class="table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody>'
        "<tr><td><code>c</code></td><td>&lt;d</td></tr></tbody></table></div>")
    assert 'target="_blank" rel="noopener noreferrer"' in convert("[x](https://example.com/a?b=1&c=2)")
    assert "<script" not in convert("a <script>alert(1)</script>")


@pytest.mark.parametrize("markdown", [
    "> quote", "```\ncode\n```", "* star", "![x](https://newqqo.github.io/vdr-review/manual/unknown.en.png)", "text\n![x](y.png)", "  - nested", "- a\n  more", "text\n- list", "- list\ntext", "![x](y.png)", "<b>x</b>",
    "| a |\n| b |", "| a | b |\n| --- | --- |\n| c |", "an `open code", "an **open bold", "## Same\n\n## Same", "##### deep", "#x", "---"])
def test_other_markdown_stops_the_build(markdown):
    with pytest.raises(ValueError):
        convert(markdown)


@pytest.mark.parametrize("language", MANUAL.LANGUAGES)
def test_the_page_is_self_contained_and_its_links_lead_somewhere(language):
    page = MANUAL.page(language, "1.2.3", REPO, SITE)
    assert not re.search(r"<(?:script|img|link|iframe|object|embed|video|audio|source|track)\b", page, re.I)
    assert "@import" not in page and "url(" not in page
    assert "default-src 'none'" in page and "1.2.3" in page
    assert f'<html lang="{MANUAL.WORDS[language]["lang"]}">' in page
    ids = re.findall(r' id="([^"]+)"', page)
    assert len(ids) == len(set(ids))
    links = re.findall(r'href="([^"]+)"', page)
    assert {link[1:] for link in links if link.startswith("#")} <= set(ids)
    assert all(link.startswith(("#", "https://")) for link in links)
    assert f"https://github.com/{REPO}/blob/main/scripts/vdr_review/ACCEPTANCE.md" in links
    # Every chapter and section is in the contents, the format notes included.
    menu = page[page.index("<nav"):page.index("</nav>")]
    assert menu.count("<a ") == len(re.findall(r"<h[23] ", page)) and menu.count("<ul>") == menu.count("</ul>")
    assert menu.count("<li>") == menu.count("</li>")


@pytest.mark.parametrize("language", MANUAL.LANGUAGES)
def test_quick_guide_uses_the_manual_opening_and_links_back_to_detail(language):
    name = MANUAL.GUIDES[language]
    _, body = MANUAL.source(name)
    opening = body[body.index("## "):body.index("### ")]
    expected, _ = MANUAL.render(opening, lambda target: MANUAL.page_link(target, name, REPO))
    for path in ("README.md", "README.zh-TW.md"):
        readme = (ROOT / path).read_text(encoding="utf-8")
        assert all(f"/{MANUAL.PAGES[language]}{part})" in readme for part in ("", "#quick"))
    for pictures in (False, True):
        page = MANUAL.page(language, "1.2.3", REPO, SITE, pictures=pictures)
        start = page.split('<section class="start">')[1].split("</section>")[0].strip()
        assert start == expected and page.count(expected) == 1
        assert all(word in start for word in ("Ctrl+S", ".vdr.json", "SRT", "Ctrl+P"))
        assert all(f'href="#{anchor}"' in page for anchor in ("quick", "full", "toc"))
        detail = page.split('<div class="reference">')[1]
        links = re.findall(r'href="#([^"]+)"', start)
        assert links and all(f'id="{target}"' in detail for target in links)


def test_first_case_downloads_stay_with_their_release_across_editions():
    # Future releases of the app may not ship the practice files again.
    base = "https://github.com/newqqo/vdr-review/releases/download/v1.68.2/"
    links = {base + name for lang in ("en", "zh-TW")
             for name in (f"VDR-first-case.{lang}.mp4", f"VDR-practice-kit.{lang}.zip")}
    documents = [(ROOT / name).read_text(encoding="utf-8") for name in ("README.md", "README.zh-TW.md")]
    documents.append(MANUAL.index("9.9.9", REPO, SITE))
    for language, name in MANUAL.GUIDES.items():
        documents.append(MANUAL.markdown_file(name, "9.9.9", REPO, SITE))
        for pictures in (False, True):
            page = MANUAL.page(language, "9.9.9", REPO, SITE, pictures=pictures)
            start = page.split('<section class="start">')[1].split("</section>")[0]
            assert "START.html" in start and links <= set(re.findall(r'<a href="([^"]+)"', start))
            assert "DEMO_VDR" in page and "SYNTHETIC_SAMPLE_FURUNO" in page
    for doc in documents:
        assert "START.html" in doc and links <= set(re.findall(r'\]\(([^)]+)\)', doc))


@pytest.mark.parametrize("language", MANUAL.LANGUAGES)
def test_every_picture_has_its_place_on_the_site_and_none_inside_the_tool(language):
    text = (HERE / MANUAL.GUIDES[language]).read_text(encoding="utf-8")
    placed = MANUAL.PICTURE.findall(text)
    assert sorted(name for _, name, _ in placed) == sorted(MANUAL.PICTURES) and {where for *_, where in placed} == {language}
    assert text.count("![") == len(placed) and [name for _, name, _ in placed] == [
        name for _, name, _ in MANUAL.PICTURE.findall((HERE / MANUAL.GUIDES["en"]).read_text(encoding="utf-8"))]
    page, plain = MANUAL.page(language, "1.2.3", REPO, SITE, pictures=True), MANUAL.page(language, "1.2.3", REPO, SITE)
    assert re.findall(r'<img src="([^"]+)"', page) == [f"manual/{name}.{language}.png" for _, name, _ in placed]
    assert "img-src 'self'" in page and "default-src 'none'" in page
    assert f'{SITE}{MANUAL.PAGES[language]}"' in plain and f'{SITE}{MANUAL.PAGES[language]}"' not in page
    for other in set(MANUAL.LANGUAGES) - {language}:
        tag = MANUAL.WORDS[other]["lang"]
        for part in ("", "#quick"):
            assert f'href="{MANUAL.PAGES[other]}{part}" lang="{tag}" hreflang="{tag}"' in page


def test_without_a_known_site_the_page_has_no_site_links():
    page = MANUAL.page("en", "1.2.3", None, "")
    assert 'href="manual' not in page and "llms.txt" not in page[:page.index("<h2")]


@pytest.mark.parametrize("sources", [MANUAL.GUIDES, MANUAL.FORMATS])
def test_all_languages_have_the_same_chapters_tables_and_lists(sources):
    def shape(name):
        text = (HERE / name).read_text(encoding="utf-8")
        return ([len(h) for h in re.findall(r"^(#+) ", text, re.M)], [row.count("|") for row in text.splitlines() if row.startswith("| ")],
                re.findall(r"^- |^\d+\. ", text, re.M))
    for name in sources.values():
        assert shape(name) == shape(sources["en"]), name


def test_the_manual_names_the_files_columns_and_keys_the_tool_writes():
    source = "".join((HERE / "src" / name).read_text(encoding="utf-8")
                     for name in ("editor.js", "handin.js", "i18n_editor.js", "i18n_app.js", "report.js", "export_wav.js", "case_file.js", "merge.js", "package.js",
                                  "project.js", "app.js", "srt.js", "heard.js", "lines.js"))
    headings = {"zh": "匯出檔的內容", "en": "Contents of the exports", "ja": "出力ファイルの内容", "zh-CN": "导出文件的内容"}
    for language, name in MANUAL.GUIDES.items():
        text = (HERE / name).read_text(encoding="utf-8")
        chapter = text[text.index("## " + headings[language]):]
        chapter = chapter[:chapter.index("\n## ", 3)]
        files = re.findall(r"^\| `([^`]+)` \|", chapter[:chapter.index("### ", chapter.index("SHA256SUMS.txt"))], re.M)
        assert len(files) == 10
        for file in files:
            ending = re.sub(r"^…|<[^>]+>(?:-<[^>]+>)?", "", file).lstrip("_")
            assert ending in source or ending in (".wav", ".srt"), (name, file)
        keys = set(re.findall(r"`([a-z0-9]+(?:_[a-z0-9]+)+)`", chapter))
        assert {"srt_source", "srt_source_ref", "srt_sources", "timing_review", "repetition_review", "time_map", "srt_range", "srt_parts"} <= keys
        assert len(keys) >= 12 and all(re.search(r"\b" + key + r"\b", source) for key in keys), (name, keys)
        assert "FULL ASTERN" in text.upper()


def test_english_pages_only_use_other_languages_in_links_to_the_other_editions():
    for path in (ROOT / "README.md", HERE / "GUIDE.en.md", HERE / "FORMATS.en.md"):
        text = path.read_text(encoding="utf-8")
        if path == ROOT / "README.md":
            text = text.replace("[繁體中文](README.zh-TW.md)", "")
            text = re.sub(r"^\| (?:繁體中文|日本語|简体中文) \| .*manual.*\.html\) \|$", "", text, flags=re.M)
        else:
            assert text.splitlines()[2] == MANUAL.translations(path.name)
            text = text.replace(MANUAL.translations(path.name), "")
        assert not re.search(r"[\u3000-\u9fff\uff01-\uffee]", text), path.name


def test_the_few_keys_on_the_page_are_the_ones_in_the_manual():
    page, editor, handin = ((HERE / "src" / name).read_text(encoding="utf-8") for name in ("app.html", "editor.js", "handin.js"))
    shown = re.findall(r"<kbd>([^<]+)</kbd>", page[page.index('<p id="keyHints">'):page.index("</p>", page.index('<p id="keyHints">'))])
    assert shown == ["Enter", "Esc", "Alt+←"]
    headings = {"zh": "快捷鍵", "en": "Keyboard shortcuts", "ja": "キーボードショートカット", "zh-CN": "快捷键"}
    for language, name in MANUAL.GUIDES.items():
        heading = f"### {headings[language]}\n"
        text = (HERE / name).read_text(encoding="utf-8")
        chapter = text[text.index(heading) + len(heading):]
        rows = re.findall(r"^\| ([^|]+) \| ", chapter[:chapter.index("\n## ")], re.M)[2:]
        # A key added to the tool must be one of these: the tool is used every few months, so nobody learns more.
        assert len(rows) == 6 and all(any(key in row for row in rows) for key in (*shown, "Ctrl+S", "Ctrl+Z")), (name, rows)
        used = set(re.findall(r"(?:Alt|Ctrl)\+(?:[A-Za-z0-9+]+|[^\s])", text))
        assert used == {"Alt+←", "Alt+→", "Ctrl+S", "Ctrl+Z", "Ctrl+P"}, (name, used)
    assert not re.search(r"(?:Alt|Ctrl)\+", re.sub(r"Alt\+(?:←|Arrow|arrows)|Ctrl\+[SZ]", "", page + editor + handin))


def test_the_tool_and_the_site_carry_the_same_manual(tmp_path, monkeypatch):
    monkeypatch.setenv("VDR_REPOSITORY", REPO)
    site = tmp_path / "_site"
    assert BUILD.main(["--site", str(site)]) == 0
    html = (site / "index.html").read_text(encoding="utf-8")
    embedded = json.loads(re.search(r"\nconst MANUAL=(\{.*?\});\n", html).group(1))
    def words(page):  # all but the pictures and the line with the links to the other editions
        return re.sub(r"<figure>.*?</figure>\n|<p class=\"edition\">.*?</p>\n", "", page[page.index("<nav"):])
    assert set(embedded) == {"zh", "en", "ja", "zh-CN"}
    for language, file in MANUAL.PAGES.items():
        shown = (site / file).read_text(encoding="utf-8")
        assert words(embedded[language]) == words(shown) and shown.count("<img") == len(MANUAL.PICTURES) and "<img" not in embedded[language]
    published = {path.name for path in site.iterdir()}
    index = (site / "llms.txt").read_text(encoding="utf-8")
    assert re.match(r"# .+\n\n> .+\n", index) and BUILD.read_version() in index
    assert all(f"{SITE}{file}#quick" in index for file in MANUAL.PAGES.values())
    assert all("#" + chapter + ")" in index for chapter in ("identifying-pending-lines", "case-file-json", "converting-times", "rules-for-processing"))
    assert f"https://github.com/{REPO}/blob/main/AGENTS.md" in index
    assert all(f"{SITE}{file})" in index for file in MANUAL.MARKDOWN.values())
    for name in ("llms.txt", *MANUAL.MARKDOWN.values()):
        for target in re.findall(r"\]\(([^)]+)\)", (site / name).read_text(encoding="utf-8")):
            assert target.startswith(("https://", "#")), (name, target)
            if target.startswith(SITE):
                file, _, part = target[len(SITE):].partition("#")
                if file.startswith("manual/"):
                    assert file in {f"manual/{MANUAL.picture_file(p, k)}" for p in MANUAL.PICTURES for k in MANUAL.LANGUAGES}, (name, target)
                    continue
                assert (file or "index.html") in published, (name, target)
                if part:
                    if file in MANUAL.PAGES.values():
                        assert f'id="{part}"' in (site / file).read_text(encoding="utf-8"), (name, target)
                        continue
                    headings = re.findall(r"^#+ (.+)$", (site / file).read_text(encoding="utf-8"), re.M)
                    assert part in {MANUAL.slug(heading) for heading in headings}, (name, target)
