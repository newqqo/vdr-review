"""Build the local VDR review HTML and the no-install colleague ZIP, or a Pages site.

The output HTML runs entirely in the browser from a local file: it reads the
selected VDR folder and optional GateHouse AIS CSV/ZIP, decodes audio locally
and uploads nothing (map tiles excepted, only if an NLSC basemap is chosen). Source lives in scripts/vdr_review/src.
"""
from __future__ import annotations

import argparse
import html as htmllib
import json
import hashlib
import os
import re
import subprocess
import zipfile
from datetime import datetime, timezone
from itertools import groupby
from pathlib import Path

import manual

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "scripts" / "vdr_review" / "src"
VENDOR = ROOT / "scripts" / "vdr_review" / "vendor" / "leaflet"
SPEEX_LICENSE = ROOT / "scripts" / "vdr_review" / "vendor" / "speex" / "COPYING"
MIT = ROOT / "LICENSE"
VERSION_FILE = ROOT / "scripts" / "vdr_review" / "VERSION"
SEMVER = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}")
# English names, the same on the site, in the releases and inside the colleague ZIP: readers of any language get them.
SITE_HTML = "vdr-review.html"
DEFAULT_OUT = ROOT / "output" / SITE_HTML
PACKAGE_NAME, PACKAGE_NOTE = "vdr-review-colleague.zip", "README.txt"
SAMPLE_ZIP = "vdr-review-sample.zip"   # the synthetic export to try the tool with (sample_export.py)
SITE_FILES = {"index.html", SITE_HTML, PACKAGE_NAME, "version.json", SAMPLE_ZIP, *manual.SITE_FILES}
RELEASE_URL = "https://github.com/{repository}/releases/tag/v{version}"
GITHUB_REMOTE = re.compile(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?")
REPOSITORY = re.compile(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
MAIN_MODULES = ("i18n.js", "i18n_core.js", "i18n_ui.js", "i18n_editor.js", "i18n_app.js", "alignment.js", "furuno.js", "hldb.js", "mp2.js", "speex.js", "dm100.js", "mp3.js", "vee_directory.js", "vee.js", "g7221.js", "itu.js", "nmea.js", "ais.js", "conning.js", "jrc.js", "vdr.js", "inputs.js", "gatehouse.js", "charts.js", "dsp.js", "review_state.js", "case_file.js", "speakers.js", "merge.js", "package.js", "project.js", "media.js", "listen.js", "stream.js", "player.js", "heard.js", "lines.js", "stretch.js", "piece.js", "typed.js", "waves.js", "srt.js", "report.js", "export_text.js", "handin.js", "editor.js", "update.js", "local.js", "workers.js", "jobs.js", "sources.js", "areas.js", "second.js", "layout.js",
                # Views of the main screen (one create() each), wired together by app.js.
                "view_util.js", "view_vessels.js", "measure.js", "map_picture.js", "view_map.js", "view_trend.js", "view_plot.js", "view_radar.js", "view_digital.js", "view_gauges.js", "view_conning.js", "view_moves.js",
                "view_raw.js", "view_alarms.js", "view_events.js", "view_ship.js", "view_sound.js", "view_targets.js", "view_values.js", "view_clock.js", "view_notes.js", "view_seek.js", "view_coverage.js", "view_streams.js", "export_range.js", "export_wav.js", "mp4.js", "export_video.js", "ships.js", "start.js", "app.js")
# Runs in the head, before the first paint.
HEAD_MODULE = "night.js"
# app.html names the files of its styles, in the order that decides which rule wins.
STYLE = re.compile(r"/\*STYLE ([\w-]+\.css)\*/\n")
WORKER_BOOT = ("i18n.js", "i18n_core.js", "g726.js", "dsp.js")
WORKER_CODECS = {
    "mp2": ("mp2.js",),
    "speex": ("speex.js",),
    "mp3": ("mp3.js",),
    "g7221": ("g7221.js", "itu.js"),
    "ogg": ("hldb.js",),
    "mix": ("listen.js",),   # enhanced playback
}
WORKER_MODULES = (*WORKER_BOOT, *(name for group in WORKER_CODECS.values() for name in group), "worker.js")
# HLD-B screens: the H.264 decoder runs only in its own worker.
HLV_WORKER_MODULES = ("h264.js", "hlv_worker.js")
INTEGRITY_WORKER_MODULES = ("i18n.js", "i18n_core.js", "case_file.js", "package.js", "furuno.js", "hldb.js", "integrity_worker.js")


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def script_safe(text: str) -> str:
    # After "<!--" a browser may read past the closing tag, and the text of the element would not be the module's.
    if re.search("</script|<!--", text, re.I):
        raise ValueError("embedded script contains a closing script tag or an HTML comment")
    return text


def read_version() -> str:
    version = read(VERSION_FILE).strip()
    if not SEMVER.fullmatch(version):
        raise ValueError(f"VERSION must be X.Y.Z, not {version!r}")
    return version


def main_modules() -> list[str]:
    return list(MAIN_MODULES)


def page_template() -> str:
    """app.html with its style files in their places."""
    return STYLE.sub(lambda name: read(SRC / "styles" / name[1]), read(SRC / "app.html"))


def build_info() -> dict:
    # built_at is the commit time (or SOURCE_DATE_EPOCH), not the clock: building the same
    # commit again must give byte-identical files, so a release can be checked and rebuilt.
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    try:
        if not (ROOT / ".git").exists():
            raise OSError("source snapshot has no repository identity")
        rev = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--short=7", "HEAD"],
                             capture_output=True, text=True, check=True).stdout.strip()
        if epoch is None:
            epoch = subprocess.run(["git", "-C", str(ROOT), "log", "-1", "--format=%ct", "HEAD"],
                                   capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        rev = "unknown"
    try:
        when = datetime.fromtimestamp(int(epoch), timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        when = datetime.now(timezone.utc)
    sources = (*main_modules(), *WORKER_MODULES, *HLV_WORKER_MODULES, *INTEGRITY_WORKER_MODULES, HEAD_MODULE)
    source_digest = hashlib.sha256("\n".join([*(read(SRC / n) for n in sources), page_template()]).encode("utf-8")).hexdigest()[:12]
    info = {"version": read_version(), "commit": rev, "source_digest": source_digest,
            "built_at": when.strftime("%Y-%m-%dT%H:%M:%SZ")}
    return info


def repository() -> str | None:
    """owner/name of the GitHub repository this build publishes from, or None if unknown.

    A fork that builds and publishes its own Pages site gets its own update source, so its
    users are never offered the upstream page in place of the fork's changes.
    """
    value = os.environ.get("VDR_REPOSITORY") or os.environ.get("GITHUB_REPOSITORY")
    if not value:
        try:
            url = subprocess.run(["git", "-C", str(ROOT), "remote", "get-url", "origin"],
                                 capture_output=True, text=True, check=True).stdout.strip()
        except (OSError, subprocess.CalledProcessError):
            return None
        match = GITHUB_REMOTE.fullmatch(url)
        value = f"{match[1]}/{match[2]}" if match else None
    if value and not REPOSITORY.fullmatch(value):
        raise ValueError(f"repository must be owner/name, not {value!r}")
    return value


def pages_site(repo: str) -> str:
    owner, name = repo.split("/")
    host = owner.lower() + ".github.io"
    return f"https://{host}/" if name.lower() == host else f"https://{host}/{name}/"


def outline(names) -> str:
    """The code of a worker with {{name.js}} for the text of a module; VDRWorkers.source() fills it in from the page."""
    return "\n".join("{{" + name + "}}" for name in names)


def audio_worker() -> str:
    # Static functions let each worker initialize only the decoder tables
    # and Wasm instances it needs. No runtime script loading or evaluation.
    initializers = [f"{codec}() {{\n{outline(names)}\n}}" for codec, names in WORKER_CODECS.items()]
    return (outline(WORKER_BOOT) + "\nconst workerCodecs = {\n" + ",\n".join(initializers)
            + "\n};\n" + outline(["worker.js"]))


def module_scripts() -> str:
    """Every module once, as script elements in the order of the page.

    A module that a worker runs too has an element of its own that carries its name: workers are put together from
    the text of these elements. One that only a worker runs is of a type that the page itself does not run.
    """
    page = main_modules()
    workers = dict.fromkeys((*WORKER_MODULES, *HLV_WORKER_MODULES, *INTEGRITY_WORKER_MODULES))

    def element(attributes, names):
        return f"<script{attributes}>" + "\n".join(script_safe(read(SRC / name)) for name in names) + "</script>"
    kept = [element(f' type="text/plain" data-module="{name}"', [name]) for name in workers if name not in page]
    run = [element(f' data-module="{own}"' if own else "", names)
           for own, names in groupby(page, key=lambda name: name if name in workers else "")]
    return "\n".join(kept + run)


def build(info: dict | None = None, repo: str | None = None) -> str:
    def literal(text):
        return json.dumps(text, ensure_ascii=False).replace("</", "<\\/")
    # An empty update source disables the update button rather than pointing at someone else's site.
    site = pages_site(repo) if repo else ""
    info = info or build_info()
    manuals = {language: script_safe(manual.page(language, info["version"], repo, site)) for language in manual.LANGUAGES}
    constants = ("const BUILD_INFO=" + json.dumps(info) + ";\nconst UPDATE_MANIFEST=" + json.dumps(site and site + "version.json")
                 + ";\nconst MANUAL=" + literal(manuals)
                 + ";\nconst WORKER_SRC=" + literal(audio_worker()) + ";\nconst HLV_WORKER_SRC=" + literal(outline(HLV_WORKER_MODULES))
                 + ";\nconst INTEGRITY_WORKER_SRC=" + literal(outline(INTEGRITY_WORKER_MODULES)) + ";\n")
    app_scripts = "<script>" + script_safe(constants) + "</script>\n" + module_scripts()
    leaflet_js = ("/* Leaflet 1.9.4, BSD-2-Clause; full license text is in the page's about section */\n"
                  + script_safe(read(VENDOR / "leaflet.js")))
    html = page_template()
    for marker, value in (("/*LEAFLET_CSS*/", read(VENDOR / "leaflet.css")),
                          ("/*NIGHT_JS*/", script_safe(read(SRC / HEAD_MODULE))),
                          ("/*LEAFLET_JS*/", leaflet_js), ("/*APP_SCRIPTS*/", app_scripts),
                          ("/*LICENSE_MIT*/", htmllib.escape(read(MIT))),
                          ("/*LICENSE_SPEEX*/", htmllib.escape(read(SPEEX_LICENSE))),
                          ("/*LICENSE_LEAFLET*/", htmllib.escape(read(VENDOR / "LICENSE")))):
        if html.count(marker) != 1:
            raise ValueError(f"template marker {marker} must appear once")
        html = html.replace(marker, value)
    return html


def write_package(package: Path, payload: bytes, built_at: str) -> None:
    package.parent.mkdir(parents=True, exist_ok=True)
    instructions = """VDR 核聽工具 / VDR Audio Review
English, 日本語, 简体中文: see below.

繁體中文
1. 將 ZIP 完整解壓縮，不要在壓縮檔內直接執行。
2. 用 Chrome 或 Edge 開啟「vdr-review.html」。不需安裝、不需 Python。
3. 按「選擇 VDR 資料夾」，選 VDR 匯出的最上層資料夾，按「開始載入」。瀏覽器寫「上傳」只是讀取授權，檔案不會傳到網路。
4. 按「播放」，在打字框輸入聽到的內容，按 Enter 記下一句。
5. 若有字幕，按「匯入」→「匯入 SRT」選字幕。若提示需要時間對照 JSON，選該 WAV 隨附的檔案。核對聲道與時間，按「匯入到 M1」（依聲道而定）。按「逐句核聽」，每句核對好再按 Enter 確認並播放下一句。
6. 關閉前按「儲存案件」（Ctrl+S），保留案件主檔（.vdr.json）和原錄音。若瀏覽器改用下載，每次儲存都會多一份，請確認下載完成。
7. 下次若看到「繼續：資料夾名稱」就按它，否則重選原資料夾。核對時段後按「開始載入」。若沒看到上次的句子，按「開啟案件」選最新的 JSON 主檔（.vdr.json）。
8. 要列印或交給別人看，按「匯出」→「可列印核聽表」。開啟下載的 HTML，按 Ctrl+P 列印或存成 PDF。

右上角的「手冊」有一頁速查與完整操作說明，離線可看。要聽打七句英文對話，請從速查另行下載練習包，解壓縮後開啟 START.html。
更新：按右上角「檢查更新」，有新版時按「下載新版」→「儲存檔案」，存到這個資料夾並取代「vdr-review.html」。
共用電腦用完後，按「關於」裡的「清除此瀏覽器的所有案件暫存」。
原始 VDR 請另行保管。本工具不是經認證的鑑定結果，正式引用前請獨立校時並核對原廠播放。

English
1. Extract the whole ZIP.
2. Open the HTML file in Chrome or Edge. No installation or Python is needed. Choose English at the top right.
3. Press "Choose VDR folder", select the top folder of the VDR export and press "Load recording". Files stay on this computer.
4. Press "Play", type what you hear and press Enter to finish each line.
5. Choose "Import" → "Import SRT" and select your subtitles. If asked for a time-alignment JSON, choose the one that came with the WAV. Check the channel and times. Press "Import into M1" (your channel may differ), then "Review by ear". Check each line and press Enter to confirm it and play the next one.
6. Before closing, press "Save case" (Ctrl+S). Keep the case file (.vdr.json) and the original recording. If your browser downloads a new copy each time, check that the download has finished.
7. Next time, press "Continue: folder name" if shown, or choose the same folder again. Check the time range and press "Load recording". If your lines are missing, press "Open case" and choose the latest JSON case file (.vdr.json).
8. To print or share the transcript, choose "Export" → "Printable transcript". Open the downloaded HTML and press Ctrl+P to print or save as PDF.

"Manual" at the top right opens the Quick guide and full instructions offline. To practice with seven spoken lines, download a separate kit from the Quick guide, extract it and open START.html.
To update, press "Check for updates" and save the new version over this HTML file in the same folder.
On a shared computer, press "Clear all case copies in this browser" in "About" when you are done.
Keep the original VDR data separately. This tool is not a certified forensic result; verify time alignment and original playback.

日本語
1. ZIP をすべて展開してください。
2. HTML ファイルを Chrome または Edge で開きます。インストールや Python は不要です。右上で日本語を選べます。
3. 「VDR フォルダーを選択」で VDR から書き出した最上位フォルダーを選び、「読み込み開始」を押します。ファイルはアップロードされません。
4. 「再生」を押し、聞き取った内容を入力して、文ごとに Enter を押します。
5. 字幕がある場合は「読み込み」→「SRT を読み込む」で字幕を選びます。時刻対照 JSON を求められたら、WAV に付属のファイルを選びます。チャンネルと時刻を確認し、「M1 に読み込む」（M1 は選択したチャンネル）を押します。「一文ずつ確認」で音声と字幕を照合し、Enter で確定して次の文に進みます。
6. 閉じる前に「案件を保存」（Ctrl+S）を押し、案件ファイル（.vdr.json）と元の録音を保管します。保存のたびに新しいファイルがダウンロードされる場合は、完了を確認してください。
7. 次回は「続ける：フォルダー名」があれば押し、なければ同じフォルダーを選び直します。時間範囲を確認して「読み込み開始」を押します。前回の文が表示されない場合は「案件を開く」で最新の JSON ファイル（.vdr.json）を選んでください。
8. 印刷や共有には「出力」→「印刷用の記録」を選びます。ダウンロードした HTML を開き、Ctrl+P で印刷または PDF として保存できます。

右上の「マニュアル」はオフラインでも読めます。英語の会話 7 文で練習するには「クイックガイド」から練習キットを別途ダウンロードし、展開して START.html を開きます。
更新するときは「更新を確認」を押し、新しいバージョンを同じフォルダーのこの HTML ファイルに上書き保存してください。
共用パソコンでは、終了後に「情報」からこのブラウザーの案件データを消去してください。
VDR 原本は別途保管してください。認証済みの鑑定結果ではありません。時刻と純正プレーヤーでの再生を照合してください。

简体中文
1. 完整解压 ZIP。
2. 用 Chrome 或 Edge 打开 HTML 文件，无需安装或 Python。右上角可选择简体中文。
3. 按“选择 VDR 文件夹”，选择 VDR 导出的最上层文件夹，再按“开始加载”。文件只读取，不会上传。
4. 按“播放”，在输入框中输入听到的内容，按 Enter 记下一句。
5. 如果有字幕，按“导入”→“导入 SRT”选择字幕。如提示需要时间对照 JSON，选择该 WAV 附带的文件。核对声道与时间，按“导入到 M1”（以所选声道为准）。按“逐句核听”，每句核对好再按 Enter 确认并播放下一句。
6. 关闭前按“保存案件”（Ctrl+S），保留案件文件（.vdr.json）和原录音。如果浏览器采用下载方式，每次保存都会多一份，请确认下载已完成。
7. 下次如果看到“继续：文件夹名称”就按它，否则重新选择原文件夹。核对时段后按“开始加载”。如果没看到上次写的句子，按“打开案件”选择最新的 JSON 文件（.vdr.json）。
8. 要打印或交给别人看，按“导出”→“可打印核听表”。打开下载的 HTML，按 Ctrl+P 打印或保存为 PDF。

右上角的“手册”有一页速查和完整操作说明，离线可看。要听写七句英文对话，请从速查另行下载练习包，解压后打开 START.html。
更新时按“检查更新”，把新版保存到同一个文件夹并替换这个 HTML 文件。
共用电脑用完后，在“关于”里清除此浏览器的案件暂存。
原始 VDR 请另外保管。本工具不是经认证的鉴定结果；请独立校时并核对原厂播放。
"""
    # Fixed entry times and modes keep the ZIP identical for the same build.
    stamp = tuple(max(1980, v) if i == 0 else v for i, v in enumerate(datetime.strptime(built_at, "%Y-%m-%dT%H:%M:%SZ").timetuple()[:6]))
    with zipfile.ZipFile(package, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in ((SITE_HTML, payload), (PACKAGE_NOTE, instructions.encode("utf-8-sig"))):
            entry = zipfile.ZipInfo(name, date_time=stamp)
            entry.compress_type, entry.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            entry.create_system = 3  # Unix on every platform, or Windows builds differ from CI in this byte
            zf.writestr(entry, data)


def verify_delivery(html: Path, package: Path, info: dict, payload: bytes) -> None:
    """Reject stale or mixed artifacts before handing them to a colleague or a release job."""
    actual = html.read_bytes()
    header = re.search(rb"const BUILD_INFO=(\{[^\n]+?\});\n", actual)
    if (actual != payload or not header or json.loads(header[1]) != info
            or info["version"] != read_version()):
        raise ValueError("HTML build identity does not match VERSION and the current build")
    with zipfile.ZipFile(package) as archive:
        if (sorted(archive.namelist()) != sorted([SITE_HTML, PACKAGE_NOTE])
                or archive.testzip() is not None or archive.read(SITE_HTML) != actual):
            raise ValueError("ZIP does not contain the matching HTML and instructions")


def write_site(site: Path, payload: bytes, info: dict, repo: str) -> dict:
    """Write the Pages directory. A deployment publishes all of it, so refuse strays."""
    if site.exists():
        stray = sorted(path.name for path in site.iterdir() if path.name not in SITE_FILES | {manual.PICTURE_FOLDER})
        if stray:
            raise ValueError(f"site directory has files that would be published: {', '.join(stray)}")
    site.mkdir(parents=True, exist_ok=True)
    (site / "index.html").write_bytes(payload)
    (site / SITE_HTML).write_bytes(payload)
    write_package(site / PACKAGE_NAME, payload, info["built_at"])
    verify_delivery(site / SITE_HTML, site / PACKAGE_NAME, info, payload)
    import sample_export  # only the site needs it; the generator reads the ZIP back before returning
    sample_export.write_zip(site / SAMPLE_ZIP)
    for name, text in manual.site_files(info["version"], repo, pages_site(repo)).items():
        (site / name).write_bytes(text.encode("utf-8"))
    if (site / "index.html").read_bytes() != payload:
        raise ValueError("Pages entry and offline HTML differ")
    manifest = {"version": info["version"], "released": info["built_at"][:10], "html": SITE_HTML,
                "sha256": hashlib.sha256(payload).hexdigest(), "bytes": len(payload),
                "notes_url": RELEASE_URL.format(repository=repo, version=info["version"])}
    (site / "version.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="output HTML path (default: output/vdr-review.html)")
    parser.add_argument("--package", type=Path, help="colleague ZIP path (default: alongside HTML)")
    parser.add_argument("--site", type=Path, help="write only the Pages directory: HTML, colleague ZIP, sample ZIP, manual and version.json")
    parser.add_argument("--check-tag", metavar="TAG", help="only check that a release tag matches VERSION, then exit")
    args = parser.parse_args(argv)
    if args.check_tag is not None:
        expected = "v" + read_version()
        if args.check_tag != expected:
            parser.error(f"tag {args.check_tag!r} does not match VERSION ({expected})")
        return 0
    if args.site and (args.out or args.package):
        parser.error("--site writes its own HTML and ZIP; do not combine it with --out or --package")
    info, repo = build_info(), repository()
    if args.site and not repo:
        parser.error("--site needs the repository it publishes from: set VDR_REPOSITORY=owner/name")
    payload = build(info, repo).encode("utf-8")
    if args.site:
        try:
            manifest = write_site(args.site, payload, info, repo)
        except ValueError as exc:
            parser.error(str(exc))
        print(json.dumps({"site": str(args.site), **manifest}, ensure_ascii=False))
        return 0
    out = args.out or DEFAULT_OUT
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(payload)
    package = args.package or out.with_name(PACKAGE_NAME)
    write_package(package, payload, info["built_at"])
    verify_delivery(out, package, info, payload)
    print(json.dumps({"output": str(out), "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest(), "package": str(package), "package_bytes": package.stat().st_size}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
