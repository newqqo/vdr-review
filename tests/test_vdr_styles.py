"""The styles of the page: files joined by build.py, and no rule for something that is no longer there. Starts no program."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "scripts" / "vdr_review" / "src"
sys.path.insert(0, str(SRC.parent))
import build  # noqa: E402

# Names that a module puts together: where the parts are.
JOINED = {"g-cue": ("view_events.js", "class=\"g-' + r.group"), "lat": ("view_map.js", "'grat-label ' + cls"), "lon": ("view_map.js", "'grat-label ' + cls")}


def rules():
    text = "\n".join(path.read_text(encoding="utf-8") for path in sorted((SRC / "styles").glob("*.css")))
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def test_the_page_names_every_style_file_once_and_the_build_puts_them_in_that_order():
    template, page = (SRC / "app.html").read_text(encoding="utf-8"), build.page_template()
    named = build.STYLE.findall(template)
    assert sorted(named) == sorted(path.name for path in (SRC / "styles").iterdir())
    assert named[0] == "base.css" and named[-2:] == ["sizes.css", "second.css"]
    # Nothing between them and nothing left out: the files in their order are the page's own style sheet.
    assert page.count("<style>") == 2 and "/*STYLE" not in page
    assert page.split("<style>\n")[1].split("</style>")[0] == "".join((SRC / "styles" / name).read_text(encoding="utf-8") for name in named)
    for name in named:
        text = (SRC / "styles" / name).read_text(encoding="utf-8")
        assert text.startswith("/* ") and text.endswith("}\n") and text.count("{") == text.count("}") and "</" not in text, name


def test_every_class_and_id_of_the_styles_is_known_to_the_page_or_to_a_module():
    markup = (SRC / "app.html").read_text(encoding="utf-8")
    sources = {path.name: path.read_text(encoding="utf-8") for path in SRC.glob("*.js")}
    everything = "\n".join([markup[markup.index("</head>"):], *sources.values(), (SRC.parent / "vendor/leaflet/leaflet.js").read_text(encoding="utf-8")])
    words = set(re.findall(r"[A-Za-z_][\w-]*", everything))
    heads = re.findall(r"([^{};]+)\{", rules())
    names = {name for head in heads if not head.strip().startswith("@") for name in re.findall(r"[.#](-?[A-Za-z_][\w-]*)", head)}
    assert len(names) > 350
    for name, (file, parts) in JOINED.items():
        assert parts in sources[file], name
    assert sorted(names - words - set(JOINED)) == []


def test_what_is_hidden_and_what_a_summary_looks_like_is_said_once():
    text = rules()
    assert "\n[hidden]{display:none!important}\n" in text and "\nsummary{list-style:none}" in text
    # Rules that only repeat them.
    assert not re.search(r"\[hidden\]\{display:none\}", text)
    assert text.count("::-webkit-details-marker") == 1
