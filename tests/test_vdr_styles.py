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


def ratio(a, b):
    """How far two colours stand apart (WCAG 2.2): 4.5 for text, 3 for marks and rings."""
    def light(colour):
        parts = [int(colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        return sum(k * (v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for k, v in zip((0.2126, 0.7152, 0.0722), parts))
    low, high = sorted((light(a), light(b)))
    return (high + 0.05) / (low + 0.05)


def test_hints_buttons_out_of_use_rings_and_marked_rows_can_be_seen():
    text = rules()
    names = {name: "#" + "".join(digit * (2 if len(digits) == 3 else 1) for digit in digits) for name, digits in re.findall(r"(--[\w-]+):#([0-9a-f]{3,6})\b", text)}

    def value(selector, name):
        body = re.findall(r"(?:^|[}\n])" + re.escape(selector) + r"\{([^{}]*)\}", text)[-1]
        found = re.findall(r"(?:^|;)" + name + r":([^;]+)", body)[-1]
        return names.get(found.removeprefix("var(").removesuffix(")"), found)

    # An example in a field and the buttons that cannot be used yet are read like any text; one colour for all fields, so that the night has it too.
    assert text.count("::placeholder") == 1 and ratio(value("::placeholder", "color"), names["--paper"]) >= 4.5
    for button in (".go:disabled", "#edcomposeAdd:disabled"):
        assert value(button, "opacity") == "1" and ratio(value(button, "color"), value(button, "background")) >= 4.5, button
    assert text.index("#edcomposeAdd:hover{") < text.index("#edcomposeAdd:disabled{")
    # The ring of the keyboard, on the dark header and on the white menus in it.
    assert ratio(value(".app-header :focus-visible", "outline-color"), names["--navy"]) >= 3
    assert ratio(value(".app-header .layout-pop :focus-visible,#about>div :focus-visible", "outline-color"), names["--paper"]) >= 3
    # A pale row is hard to tell on a projector: the current one and the one of a ship that is close have a bar as well.
    for row, bar in (("table.digital tr.cur", "table.digital tr.cur>:first-child"), ("table.targets tr.close", "table.targets tr.close td:first-child")):
        assert ratio(re.search(r"#[0-9a-f]{6}", value(bar, "box-shadow")).group(), value(row, "background")) >= 3, row


def test_times_on_the_waveforms_and_the_time_axis_are_large_and_dark_enough():
    # The waveforms are drawn at double size, the time axis at its own.
    for name, least in (("waves.js", 24), ("view_seek.js", 12)):
        source = (SRC / name).read_text(encoding="utf-8")
        sizes = [int(size) for size in re.findall(r"font = '(\d+)px", source)]
        assert sizes and min(sizes) >= least, (name, sizes)
        written = [colour for part in (r"fillStyle = '(#[0-9a-f]{6})'; *g\.(?:font|fillText)", r"\bink = '(#[0-9a-f]{6})'", r"tone\('(#[0-9a-f]{6})', 'ink'\)") for colour in re.findall(part, source)]
        assert len(written) >= 1 and all(ratio(colour, "#f8faf9") >= 4.5 for colour in written), (name, written)
        # Also on the grey of what is not read yet, the darkest ground a word stands on.
        assert "#45565f" in written and ratio("#45565f", "#dee3e1") >= 4.5


def test_what_is_hidden_and_what_a_summary_looks_like_is_said_once():
    text = rules()
    assert "\n[hidden]{display:none!important}\n" in text and "\nsummary{list-style:none}" in text
    # Rules that only repeat them.
    assert not re.search(r"\[hidden\]\{display:none\}", text)
    assert text.count("::-webkit-details-marker") == 1
