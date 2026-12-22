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
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "scripts" / "vdr_review" / "src"
VENDOR = ROOT / "scripts" / "vdr_review" / "vendor" / "leaflet"
SPEEX_LICENSE = ROOT / "scripts" / "vdr_review" / "vendor" / "speex" / "COPYING"
MIT = ROOT / "LICENSE"
VERSION_FILE = ROOT / "scripts" / "vdr_review" / "VERSION"
SEMVER = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}")
DEFAULT_OUT = ROOT / "output" / "VDR核聽工具.html"
# The HTML name inside the colleague ZIP. An update offers to save over the file that is open, so this name stays.
BUNDLE_HTML = "開啟VDR核聽工具.html"
PACKAGE_NAME = "VDR核聽工具_同事版.zip"
SITE_HTML = "vdr-review.html"
SAMPLE_ZIP = "vdr-review-sample.zip"   # the synthetic export to try the tool with (sample_export.py)
SITE_FILES = {"index.html", SITE_HTML, PACKAGE_NAME, "version.json", SAMPLE_ZIP}
RELEASE_URL = "https://github.com/{repository}/releases/tag/v{version}"
GITHUB_REMOTE = re.compile(r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?")
REPOSITORY = re.compile(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
MAIN_MODULES = ("i18n.js", "i18n_core.js", "i18n_ui.js", "i18n_editor.js", "i18n_app.js", "alignment.js", "furuno.js", "hldb.js", "mp2.js", "speex.js", "dm100.js", "mp3.js", "vee_directory.js", "vee.js", "g7221.js", "itu.js", "vdr.js", "inputs.js", "gatehouse.js", "charts.js", "dsp.js", "review_state.js", "project.js", "media.js", "stream.js", "report.js", "editor.js", "update.js", "local.js", "workers.js", "layout.js",
                # Views of the main screen (one create() each), wired together by app.js.
                "view_util.js", "view_vessels.js", "view_map.js", "view_trend.js", "view_plot.js", "view_radar.js", "view_digital.js", "view_gauges.js", "view_conning.js", "view_moves.js",
                "view_raw.js", "view_events.js", "view_ship.js", "view_streams.js", "export_wav.js", "app.js")
WORKER_BOOT = ("i18n.js", "i18n_core.js", "g726.js", "dsp.js")
WORKER_CODECS = {
    "mp2": ("mp2.js",),
    "speex": ("speex.js",),
    "mp3": ("mp3.js",),
    "g7221": ("g7221.js", "itu.js"),
    "ogg": ("hldb.js",),
}
WORKER_MODULES = (*WORKER_BOOT, *(name for group in WORKER_CODECS.values() for name in group), "worker.js")
# HLD-B screens: the H.264 decoder runs only in its own worker.
HLV_WORKER_MODULES = ("h264.js", "hlv_worker.js")
INTEGRITY_WORKER_MODULES = ("i18n.js", "i18n_core.js", "project.js", "furuno.js", "hldb.js", "integrity_worker.js")


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def script_safe(text: str) -> str:
    if "</script" in text.lower():
        raise ValueError("embedded script contains a closing script tag")
    return text


def read_version() -> str:
    version = read(VERSION_FILE).strip()
    if not SEMVER.fullmatch(version):
        raise ValueError(f"VERSION must be X.Y.Z, not {version!r}")
    return version


def main_modules() -> list[str]:
    return list(MAIN_MODULES)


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
    sources = (*main_modules(), *WORKER_MODULES, *HLV_WORKER_MODULES, *INTEGRITY_WORKER_MODULES, "app.html")
    source_digest = hashlib.sha256("\n".join(read(SRC / n) for n in sources).encode("utf-8")).hexdigest()[:12]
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


def scripts(names) -> str:
    return "\n".join(read(SRC / name) for name in names)


def audio_worker() -> str:
    # Static functions let each worker initialize only the decoder tables
    # and Wasm instances it needs. No runtime script loading or evaluation.
    initializers = [f"{codec}() {{\n{scripts(names)}\n}}" for codec, names in WORKER_CODECS.items()]
    return (scripts(WORKER_BOOT) + "\nconst workerCodecs = {\n" + ",\n".join(initializers)
            + "\n};\n" + read(SRC / "worker.js"))


def build(info: dict | None = None, repo: str | None = None) -> str:
    def literal(text):
        return json.dumps(text, ensure_ascii=False).replace("</", "<\\/")
    worker_literal, hlv_worker_literal = literal(audio_worker()), literal(scripts(HLV_WORKER_MODULES))
    # An empty update source disables the update button rather than pointing at someone else's site.
    manifest_url = pages_site(repo) + "version.json" if repo else ""
    app_js = ("const BUILD_INFO=" + json.dumps(info or build_info()) + ";\nconst UPDATE_MANIFEST=" + json.dumps(manifest_url)
              + ";\nconst WORKER_SRC=" + worker_literal + ";\nconst HLV_WORKER_SRC=" + hlv_worker_literal + ";\n"
              + "const INTEGRITY_WORKER_SRC=" + literal(scripts(INTEGRITY_WORKER_MODULES)) + ";\n"
              + "\n".join(script_safe(read(SRC / name)) for name in main_modules()))
    leaflet_js = ("/* Leaflet 1.9.4, BSD-2-Clause; full license text is in the page's about section */\n"
                  + script_safe(read(VENDOR / "leaflet.js")))
    html = read(SRC / "app.html")
    for marker, value in (("/*LEAFLET_CSS*/", read(VENDOR / "leaflet.css")),
                          ("/*LEAFLET_JS*/", leaflet_js), ("/*APP_JS*/", app_js),
                          ("/*LICENSE_MIT*/", htmllib.escape(read(MIT))),
                          ("/*LICENSE_SPEEX*/", htmllib.escape(read(SPEEX_LICENSE))),
                          ("/*LICENSE_LEAFLET*/", htmllib.escape(read(VENDOR / "LICENSE")))):
        if html.count(marker) != 1:
            raise ValueError(f"template marker {marker} must appear once")
        html = html.replace(marker, value)
    return html


def write_package(package: Path, payload: bytes, built_at: str) -> None:
    package.parent.mkdir(parents=True, exist_ok=True)
    instructions = """VDR 核聽工具｜同事試用版

1. 先將 ZIP 完整解壓縮，不要在壓縮檔內直接執行。
2. 用 Chrome 或 Edge 開啟「開啟VDR核聽工具.html」。不需安裝、不需 Python。
   右上角可切換繁體中文／English／日本語／简体中文，會記住選擇；不會改寫字幕或案件內容。
3. 選單一 VDR 原始資料夾。瀏覽器的「上傳」或「允許查看檔案」只是讀取授權，檔案不會傳到網路。
   FURUNO VR-7000／7000S：選 Live Player 以 Furuno Format 抽取出的那一層資料夾（含 block 檔與 Track.txt）。
   Danelec 下載檔：選放 .vee 檔的資料夾（一個資料夾只放一個 .vee）。每分鐘一個資料夾的匯出：選含各分鐘資料夾與 sys.ini 的那一層。
   HLD-B 與其他分檔匯出：選整份匯出的最上層。
   下次開啟時，開始畫面會列出「繼續：資料夾名稱」，按一下並允許，就用上次的時段重新開啟，
   而且資料夾沒變動時不必把錄音整份重讀。共用電腦用完請清除暫存（見下方）。
   選用：開始畫面的「加入其他資料」可加 GateHouse AIS 與海圖圖層（航道、等深線、助導航設施、沉船等「SHP 版」ZIP）；
   海圖只在本機讀取，僅供參考，不是航行用海圖，圖資日期可能和事故日期不同。
4. 按「開始載入」，在「雙區」一邊看航跡一邊核聽。在「直接打字」輸入逐字稿，按 Enter 完成一句。
   Shift+Enter 換行。中文字選字時的 Enter 不送出。地圖下方開啟「波形」可切軌與跳聽。
   拖曳分隔線或用方向鍵調整大小。按「固定」後可並看兩個工具。瀏覽器會記住版面，按「還原版面」恢復預設。
   播放列下方一列是播放位置當下的船況（船位、艏向、航速、舵角、俥鐘等，取自各儀器送給 VDR 的資料）；
   「作動中警報」括號內是超過 10 分鐘沒再收到的數目，那些警報未必仍在發生。
   地圖下方的「事件」依時間列出聽寫句子、俥鐘、警報、門、訊息等，點時間即跳聽，可篩選並匯出 CSV。
5. 按「儲存案件」選一個 JSON 主檔；後續更新同一檔案。
   若瀏覽器僅能下載副本，畫面會提醒「尚未正式存檔」；請將下載檔覆蓋既有主檔並自行確認。
   瀏覽器暫存只是復原用，關閉前務必確認主檔已存妥。
6. 打字框下方的「匯出音檔／匯入 SRT」可匯出片段交給任意支援 SRT 的轉錄工具，再匯回 SRT 與同包的時間對照 JSON。
   交付按「匯出調查成果」；原始 VDR 不會打進成果包。
   下載送出前可按「取消匯出」。若大型 ZIP 下載中斷，請在五分鐘內按「重新下載剛才的 ZIP」。
   校時後若核聽時段跨日，跳至指定時間時請填完整日期與時間。
   「下一句未核」會暫停並跳到本聲道未核的句子。先核對原始 UTC、校時依據及時區。
   「交接檢查」可查缺段與未定位筆記，下載核聽表後用 Ctrl+P 列印（A4 橫向）。
   成果包內 WAV、SRT 只含所選聲道，但案件主檔和事件表不受畫面篩選限制。
   交付前請確認敏感內容，解壓後用 SHA256SUMS.txt 核對其餘九檔，清單請另存。
7. 換電腦或瀏覽器續做：載入同一份 VDR 後按「開啟案件」選主檔；畫面還沒有句子時，
   按「開啟案件」完整載入，包括事件筆記與校時。
   已有內容時主要按鈕是「合併，保留目前內容」，只加入句子，前段不會被取代。
   舊版 JSON 需先核對 UTC 日期與同一份錄音，重疊內容兩份保留。
   交接時建議雙方使用同版工具。主檔上限 64 MiB，若出現「覆誦來源待核」請確認原句並另存。
8. 有畫面時，在地圖旁展開「雷達／ECDIS 畫面」，可切換「畫面時間」和「VDR 收到時間」。與 JRC 播放程式核對時選收到時間。
   在「航行設定」按「記下此刻」記錄含時區的錄音位置。手填外部事件請附日期與時區，跨日後仍能精確定位。
   匯出前查看聲道首尾及段中缺口。補零不能證明現場沒有聲音。

預設不載入地圖底圖，不連網；錄音和逐字稿不會上傳。
需要時在「開始載入」前把「地圖底圖」選成國土底圖（只涵蓋臺灣），會向國土測繪中心下載案件所在區域的圖磚；工具會記住選擇。
請先儲存案件再按「換資料夾／時段」重選。暫存可能因容量不足或權限受限而失敗。
共用電腦用完後，按右上角「關於」裡的「清除此瀏覽器的所有案件暫存」，記住的資料夾和錄音索引也會一併清除。
右上角「檢查更新」可確認有沒有新版；只有按下時才會連線。有新版時按「下載新版」→「儲存檔案」，
存到這個資料夾並取代「開啟VDR核聽工具.html」，之後開同一個檔就是新版。
本工具不修改原始檔。各格式依實際匯出推定的格式讀取，不代表各廠牌各機型均已實機驗證。
遇到不支援格式請保留錯誤資訊交承辦人，不要自行改名或重編碼原始證據。
缺段不是靜音證據；加強音僅供核聽。正式引用前請獨立校時並核對原廠播放。
聽不清楚寫〔不明〕，不要補字。授權全文與版本在右上角「關於」。

English
Extract the ZIP, then open the HTML file in Chrome or Edge. No installation or Python is needed.
Choose English at the top right, select one original VDR folder, then load it.
Drag a divider or use the arrow keys to resize. Pin a tool below the map to keep it beside another.
The browser remembers your layout. Choose Reset layout to restore the defaults.
Listen and type; Enter completes a cue, Shift+Enter starts a new line. Save your case to a JSON file before closing.
Language switching does not translate or replace transcripts. Audio/transcripts are not uploaded; the map has no basemap unless you choose an NLSC (Taiwan) basemap, whose tiles use the internet.
Reopen the saved case before handoff. Use the same version and keep the JSON within 64 MiB.
For JRC screen comparisons select VDR receive time. Check gaps before interpreting quiet passages.
Cancel an export before the download starts. If a large ZIP download stops, use the retry link within five minutes.
Include the date when jumping to a time in a corrected window spanning midnight.
Next pending cue pauses playback on the current channel. Check source UTC, the correction basis and the time zone.
Use Handover check to review gaps and unresolved notes. Print the downloaded transcript with Ctrl+P (A4 landscape).
Only the selected channel has WAV and SRT files. Display filters do not limit the case file or bundled event table.
Check sensitive content before sharing. Verify the nine extracted files against SHA256SUMS.txt and keep a separate copy of the list.
"Check for updates" at the top right connects only when you press it. To update, save the new version over this HTML file in the same folder.
Keep the original VDR and your case JSON separately. This tool is not a certified forensic result; verify time alignment and original playback.

日本語
ZIP を展開し、HTML ファイルを Chrome または Edge で開いてください。インストールや Python は不要です。
右上で日本語を選び、単一の VDR 元データフォルダーを選択して読み込みます。
境界線をドラッグするか矢印キーで幅や高さを調整します。地図の下のツールを固定すると、別のツールと並べて表示できます。
ブラウザーが配置を記憶します。「配置を戻す」で初期配置に戻ります。
聞きながら入力し、Enter で字幕を確定、Shift+Enter で改行します。閉じる前に案件を JSON ファイルへ保存してください。
言語切替で字幕や案件内容は変更されません。音声・字幕はアップロードされません。背景地図は既定で読み込まず、国土背景地図（台湾）を選んだ場合のみインターネットを使用します。
引継ぎ前に同じバージョンで保存した案件を開き直してください。JSON の上限は 64 MiB です。
JRC の画像と比較する場合は VDR 受信時刻を選び、無音区間は欠損の有無を確認してください。
ダウンロード開始前は書き出しをキャンセルできます。大きな ZIP のダウンロードが中断した場合は、5 分以内に再ダウンロードしてください。
時刻補正後の区間が日付をまたぐ場合は、移動先の時刻と日付を入力してください。
「次の未確認箇所」で選択中のチャンネルの該当位置に移動し、一時停止します。元の UTC、補正根拠、時間帯を確認してください。
「引き継ぎ確認」で欠損と時刻未確定のメモを確認できます。記録をダウンロードし、Ctrl+P で印刷します（A4 横）。
WAV と SRT は選択中のチャンネルのみです。画面の絞り込みは案件ファイルと同梱のイベント一覧には適用されません。
共有前に機密情報を確認してください。展開した残りの 9 ファイルを SHA256SUMS.txt と照合し、一覧を別途保管してください。
右上の「更新を確認」は、押したときだけ接続します。更新するときは、新しいバージョンを同じフォルダーのこの HTML ファイルに上書き保存してください。
VDR 原本と案件 JSON は別途保管してください。認証済みの鑑定結果ではありません。時刻と純正プレーヤーでの再生を照合してください。

简体中文
完整解压 ZIP，用 Chrome 或 Edge 打开 HTML 文件，无需安装或 Python。
右上角选择简体中文，选择单份 VDR 原始文件夹后加载。
拖动分隔线或使用方向键调整大小。固定地图下方的工具后可同时查看两个工具。浏览器会记住布局，按“还原布局”恢复默认设置。
边听边输入，Enter 完成一句，Shift+Enter 换行；关闭前将案件保存为 JSON 文件。
切换语言不会改写字幕或案件。录音和字幕不会上传。默认不加载地图底图；选择国土底图（台湾）时才需要联网。
交接前请用相同版本重新打开已保存的案件。JSON 上限为 64 MiB。
与 JRC 比对画面时请选择 VDR 收到时间。判读静音前请先检查音频缺段。
下载开始前可以取消导出。大型 ZIP 下载中断时，请在五分钟内点击重新下载链接。
校时后的核听时段跨日时，跳转请填写完整日期和时间。
“下一句未核”会暂停并跳到当前声道未核的句子。先核对原始 UTC、校时依据和时区。
“交接检查”可查看缺段和未定位的笔记，下载核听表后用 Ctrl+P 打印（A4 横向）。
成果包里的 WAV、SRT 仅含所选声道，但案件主文件和事件表不受画面筛选限制。
交付前请确认敏感内容，解压后用 SHA256SUMS.txt 核对其余九个文件，并单独保存清单。
右上角“检查更新”只有按下时才会连线。更新时把新版保存到同一个文件夹并替换这个 HTML 文件。
原始 VDR 与案件 JSON 请另外保管。本工具不是经认证的鉴定结果；请独立校时并核对原厂播放。
"""
    # Fixed entry times and modes keep the ZIP identical for the same build.
    stamp = tuple(max(1980, v) if i == 0 else v for i, v in enumerate(datetime.strptime(built_at, "%Y-%m-%dT%H:%M:%SZ").timetuple()[:6]))
    with zipfile.ZipFile(package, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in ((BUNDLE_HTML, payload), ("使用說明.txt", instructions.encode("utf-8-sig"))):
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
        if (sorted(archive.namelist()) != sorted([BUNDLE_HTML, "使用說明.txt"])
                or archive.testzip() is not None or archive.read(BUNDLE_HTML) != actual):
            raise ValueError("ZIP does not contain the matching HTML and instructions")


def write_site(site: Path, payload: bytes, info: dict, repo: str) -> dict:
    """Write the Pages directory. A deployment publishes all of it, so refuse strays."""
    if site.exists():
        stray = sorted(path.name for path in site.iterdir() if path.name not in SITE_FILES)
        if stray:
            raise ValueError(f"site directory has files that would be published: {', '.join(stray)}")
    site.mkdir(parents=True, exist_ok=True)
    (site / "index.html").write_bytes(payload)
    (site / SITE_HTML).write_bytes(payload)
    write_package(site / PACKAGE_NAME, payload, info["built_at"])
    verify_delivery(site / SITE_HTML, site / PACKAGE_NAME, info, payload)
    import sample_export  # only the site needs it; the generator reads the ZIP back before returning
    sample_export.write_zip(site / SAMPLE_ZIP)
    if (site / "index.html").read_bytes() != payload:
        raise ValueError("Pages entry and offline HTML differ")
    manifest = {"version": info["version"], "released": info["built_at"][:10], "html": SITE_HTML,
                "sha256": hashlib.sha256(payload).hexdigest(), "bytes": len(payload),
                "notes_url": RELEASE_URL.format(repository=repo, version=info["version"])}
    (site / "version.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="output HTML path (default: output/VDR核聽工具.html)")
    parser.add_argument("--package", type=Path, help="colleague ZIP path (default: alongside HTML)")
    parser.add_argument("--site", type=Path, help="write only the Pages directory: HTML, colleague ZIP, sample ZIP and version.json")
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
