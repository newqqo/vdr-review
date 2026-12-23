"""Portable CI tests: no ambient pytest config or real case input is needed."""
import importlib.util
import os
from pathlib import Path
import re
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("vdr_test_runner", ROOT / "scripts/vdr_review/run_tests.py")
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


def load(name):
    spec = importlib.util.spec_from_file_location(Path(name).stem, ROOT / "scripts/vdr_review" / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fixture_root(tmp_path):
    (tmp_path / "scripts/vdr_review/src").mkdir(parents=True)
    (tmp_path / "scripts/vdr_review/src/app.html").write_text("synthetic", encoding="utf-8")
    (tmp_path / "tests").mkdir()
    return tmp_path


def test_runner_selects_only_vdr_tests_from_explicit_root(tmp_path):
    root = fixture_root(tmp_path)
    for name in ("test_vdr_z.py", "test_archive_print.py", "test_vdr_a.py"):
        (root / "tests" / name).touch()
    assert [path.name for path in RUNNER.test_paths(root)] == ["test_vdr_a.py", "test_vdr_z.py"]


def test_runner_rejects_wrong_or_empty_root(tmp_path):
    with pytest.raises(ValueError, match="not a VDR source root"):
        RUNNER.test_paths(tmp_path)
    fixture_root(tmp_path)
    with pytest.raises(ValueError, match="no VDR tests"):
        RUNNER.test_paths(tmp_path)


@pytest.mark.parametrize("missing", ["node", "ffmpeg"])
def test_runner_requires_node_and_ffmpeg_instead_of_allowing_skips(monkeypatch, missing):
    monkeypatch.setattr(RUNNER.shutil, "which", lambda name: None if name == missing else name)
    monkeypatch.setattr(RUNNER.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(stdout="version", stderr=""))
    with pytest.raises(ValueError, match=missing):
        RUNNER.check_tools()


def test_runner_rejects_broken_reference_executable(monkeypatch):
    monkeypatch.setattr(RUNNER.shutil, "which", lambda name: name)

    def broken(*args, **kwargs):
        raise RUNNER.subprocess.CalledProcessError(1, args[0])

    monkeypatch.setattr(RUNNER.subprocess, "run", broken)
    with pytest.raises(ValueError, match="could not run: node"):
        RUNNER.check_tools()


@pytest.mark.parametrize("hook", ["pytest_collectreport", "pytest_runtest_logreport"])
def test_any_test_or_collection_skip_fails_otherwise_green_gate(hook):
    plugin = RUNNER.NoSkippedTests()
    getattr(plugin, hook)(SimpleNamespace(skipped=True, nodeid="synthetic::skipped"))
    session = SimpleNamespace(exitstatus=0)
    plugin.pytest_sessionfinish(session, 0)
    assert session.exitstatus == 1


def test_skip_gate_preserves_existing_error_status():
    plugin = RUNNER.NoSkippedTests()
    plugin.pytest_runtest_logreport(SimpleNamespace(skipped=True, nodeid="synthetic::skipped"))
    session = SimpleNamespace(exitstatus=2)
    plugin.pytest_sessionfinish(session, 2)
    assert session.exitstatus == 2


def test_runner_ignores_parent_config_plugins_and_addopts_then_restores_environment(tmp_path, monkeypatch):
    root = fixture_root(tmp_path)
    (root / "tests/test_vdr_synthetic.py").touch()
    (root / "pyproject.toml").write_text("intentionally not valid pytest config", encoding="utf-8")
    monkeypatch.setattr(RUNNER, "check_tools", lambda: None)
    monkeypatch.setenv("PYTEST_ADDOPTS", "--bad-ambient-option")
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "old-value")
    monkeypatch.setenv("PYTEST_PLUGINS", "not_an_installed_plugin")
    captured = {}

    def fake_pytest_main(command, plugins):
        captured["command"] = command
        assert os.environ["PYTEST_DISABLE_PLUGIN_AUTOLOAD"] == "1"
        assert "PYTEST_ADDOPTS" not in os.environ
        assert "PYTEST_PLUGINS" not in os.environ
        assert "--noconftest" in command
        config = Path(command[command.index("-c") + 1])
        assert config.read_text(encoding="utf-8") == "[pytest]\n"
        assert isinstance(plugins[0], RUNNER.NoSkippedTests)
        return 0

    monkeypatch.setattr(pytest, "main", fake_pytest_main)
    assert RUNNER.main(["--root", str(root), "--basetemp", str(tmp_path / "pytest-tmp")]) == 0
    assert captured["command"][-1] == str(root / "tests/test_vdr_synthetic.py")
    assert os.environ["PYTEST_ADDOPTS"] == "--bad-ambient-option"
    assert os.environ["PYTEST_DISABLE_PLUGIN_AUTOLOAD"] == "old-value"
    assert os.environ["PYTEST_PLUGINS"] == "not_an_installed_plugin"


def test_jobs_run_every_file_once_and_any_file_that_does_not_pass_fails_the_run(tmp_path, monkeypatch, capsys):
    root, calls = fixture_root(tmp_path), []
    for size, name in enumerate(("test_vdr_a.py", "test_vdr_b.py", "test_vdr_c.py", "test_other.py")):
        (root / "tests" / name).write_text("#" * size, encoding="utf-8")

    def call(command):
        calls.append(command)
        # 5 is what pytest returns when a file holds no tests.
        return (5, "long story\nno tests ran\n") if "test_vdr_b.py" in command else (0, "...\n3 passed\n")

    paths = RUNNER.test_paths(root)
    assert RUNNER.run_files(root, paths, 1, tmp_path / "tmp", call) == ["test_vdr_b.py"]
    assert [c[c.index("--only") + 1] for c in calls] == ["test_vdr_c.py", "test_vdr_b.py", "test_vdr_a.py"]
    assert all(Path(c[1]).name == "run_tests.py" and c[c.index("--root") + 1] == str(root) for c in calls)
    assert len({c[c.index("--basetemp") + 1] for c in calls}) == 3
    out = capsys.readouterr().out
    assert "long story" in out and "test_vdr_a.py: 3 passed" in out and "2 of 3 test files passed: failed test_vdr_b.py" in out

    monkeypatch.setattr(RUNNER, "check_tools", lambda: None)
    for failed in ([], ["test_vdr_b.py"]):
        monkeypatch.setattr(RUNNER, "run_files", lambda *args: failed)
        assert RUNNER.main(["--root", str(root), "--jobs", "4"]) == len(failed)
    for wrong in (["--only", "test_other.py"], ["--jobs", "0"]):
        with pytest.raises(SystemExit):
            RUNNER.main(["--root", str(root), *wrong])


def test_one_file_can_be_run_alone(tmp_path, monkeypatch):
    root, seen = fixture_root(tmp_path), []
    for name in ("test_vdr_a.py", "test_vdr_b.py"):
        (root / "tests" / name).touch()
    monkeypatch.setattr(RUNNER, "check_tools", lambda: None)
    monkeypatch.setattr(pytest, "main", lambda command, plugins: seen.append(command) or 0)
    assert RUNNER.main(["--root", str(root), "--only", "test_vdr_b.py", "--jobs", "4"]) == 0
    assert [arg for arg in seen[0] if arg.endswith(".py")] == [str(root / "tests/test_vdr_b.py")]


def test_ci_checks_public_content_then_builds_and_tests_with_minimal_dependencies():
    workflow = (ROOT / ".github/workflows/vdr-ci.yml").read_text(encoding="utf-8")
    assert "requirements-test.txt" in workflow
    assert "requirements.lock" not in workflow
    assert "--no-deps -e" not in workflow
    assert "actions/setup-node@" in workflow and "ffmpeg -version" in workflow
    check, build, test = (workflow.index(step) for step in ("check_public.py", "build.py --out", "run_tests.py --root ."))
    assert check < build < test
    assert workflow.count("run_tests.py --root .") == 1
    # Docs, licence and ignore-rule changes must also pass the public check.
    assert "paths:" not in workflow
    assert "verify_longform.py" not in workflow and "deploy-pages" not in workflow
    # The downloadable sample is loaded in the tool the same run built.
    assert workflow.index("verify_integrity.py") < workflow.index("verify_sample.py --html output/VDR-review.html")


def test_browser_checks_that_ci_runs_find_chrome_on_linux():
    # The workflows run on Linux, where the Windows install path does not exist: one place looks for Chrome on PATH.
    folder = ROOT / "scripts/vdr_review"
    assert '"chrome": shutil.which("google-chrome") or' in (folder / "verify_longform.py").read_text(encoding="utf-8")
    for script in [*folder.glob("verify_*.py"), folder / "smoke_browser.py", folder / "readme_screenshot.py", folder / "manual_pictures.py"]:
        text = script.read_text(encoding="utf-8")
        assert "BROWSERS[" in text and ("BROWSERS = {" in text or "from verify_longform import" in text), script.name
        assert script.name == "verify_longform.py" or "chrome.exe" not in text, script.name


def test_every_browser_check_belongs_to_a_group_that_ci_runs():
    checks = load("browser_checks.py")
    grouped = {name: {check[0] for check in group} for name, group in checks.GROUPS.items()}
    folder = ROOT / "scripts/vdr_review"
    assert set().union(*grouped.values()) == {p.name for p in folder.glob("verify_*.py")} | {"smoke_browser.py", "readme_screenshot.py", "manual_pictures.py"}
    main = (ROOT / ".github/workflows/vdr-ci.yml").read_text(encoding="utf-8")
    assert all(name in main for name in grouped["sample"])
    workflow = (ROOT / ".github/workflows/vdr-browser.yml").read_text(encoding="utf-8")
    listed = re.search(r"group: \[(.*)\]", workflow)[1].split(", ")
    assert set(listed) == set(grouped) - {"sample"} and len(listed) == len(set(listed))
    assert "fail-fast: false" in workflow and "continue-on-error" not in workflow
    assert "contents: read" in workflow and "write" not in workflow and "secrets" not in workflow


def test_a_group_runs_all_its_checks_and_names_the_ones_that_failed(capsys):
    checks, calls = load("browser_checks.py"), []

    def call(command):
        calls.append(command[1:])
        return 1 if "verify_hldb.py" in command[1] else 0

    html = Path("page.html")
    assert checks.run(html, ["formats"], call) == ["verify_hldb.py"]
    assert [Path(c[0]).name for c in calls] == [c[0] for c in checks.GROUPS["formats"]] and all(c[1:3] == ["--html", "page.html"] for c in calls)
    assert "verify_hldb.py: FAILED (1)" in capsys.readouterr().out
    calls.clear()
    assert checks.run(html, ["workbench"], call) == [] and calls[1][3:] == ["--layout-only"]


def test_release_loads_the_sample_it_publishes_before_deploying():
    _, _, jobs = release_workflow()
    build = jobs["build"]
    check = "verify_sample.py --html _site/vdr-review.html --zip _site/vdr-review-sample.zip"
    pictures = "manual_pictures.py --html _site/vdr-review.html --out _site/manual"
    assert build.index("build.py --site _site") < build.index(check) < build.index(pictures) < build.index("upload-pages-artifact@")


def test_ci_type_checks_with_one_pinned_typescript_that_is_never_saved():
    workflow = (ROOT / ".github/workflows/vdr-ci.yml").read_text(encoding="utf-8")
    install = re.findall(r"npm install .*", workflow)
    assert len(install) == 1 and "--no-save" in install[0] and "--no-package-lock" in install[0] and "--ignore-scripts" in install[0]
    assert re.findall(r"typescript@\S+", workflow) == ["typescript@6.0.3"]
    assert workflow.index("check_public.py") < workflow.index("npm install") < workflow.index("check_types.js") < workflow.index("build.py --out")
    assert workflow.count("check_types.js") == 1


def release_workflow():
    workflow = (ROOT / ".github/workflows/vdr-release.yml").read_text(encoding="utf-8")
    head, _, body = workflow.partition("\njobs:\n")
    parts = re.split(r"^  (build|deploy|release):\n", body, flags=re.M)
    return workflow, head, dict(zip(parts[1::2], parts[2::2]))


def test_ci_only_builds_and_tests_and_never_publishes():
    workflow = (ROOT / ".github/workflows/vdr-ci.yml").read_text(encoding="utf-8")
    assert "branches: [main]" in workflow and "pull_request:" in workflow and "tags:" not in workflow
    assert "contents: read" in workflow
    for forbidden in ("contents: write", "pages: write", "id-token", "upload-pages-artifact", "gh release", "--site"):
        assert forbidden not in workflow, forbidden


def test_release_starts_only_from_a_tag_or_by_hand():
    _, head, jobs = release_workflow()
    assert 'tags: ["v*"]' in head and "workflow_dispatch:" in head
    assert "branches:" not in head and "pull_request" not in head
    assert set(jobs) == {"build", "deploy", "release"}


def test_release_jobs_hold_only_the_permissions_they_need():
    _, head, jobs = release_workflow()
    granted = {name: set(re.findall(r"^      ([a-z-]+): (?:read|write)$", job, flags=re.M)) for name, job in jobs.items()}
    assert "permissions: {}" in head
    assert granted == {"build": {"contents"}, "deploy": {"pages", "id-token"}, "release": {"contents"}}
    assert "contents: read" in jobs["build"] and "contents: write" in jobs["release"]
    assert "persist-credentials: false" in jobs["build"]


def test_release_publishes_only_after_the_tag_check_public_check_and_tests_pass():
    workflow, _, jobs = release_workflow()
    steps = ("--check-tag", "check_public.py", "run_tests.py --root .", "build.py --site _site", "upload-pages-artifact@", "upload-artifact@")
    positions = [jobs["build"].index(step) for step in steps]
    assert positions == sorted(positions)
    assert workflow.count("run_tests.py --root .") == 1 and workflow.count("--site") == 1
    assert "needs: build" in jobs["deploy"] and "deploy-pages@" in jobs["deploy"]
    assert "name: github-pages" in jobs["deploy"]
    assert "needs: deploy" in jobs["release"] and "gh release create" in jobs["release"]
    for bypass in ("continue-on-error", "always()", "|| true", "if:"):
        assert bypass not in workflow, bypass


def test_release_attaches_the_deployed_files_under_ascii_names():
    workflow, _, jobs = release_workflow()
    assert workflow.isascii()
    assert "name: release-files" in jobs["build"] and "name: release-files" in jobs["release"]
    assert "cp site/vdr-review.html site/version.json site/vdr-review-sample.zip assets/" in jobs["release"]
    # Two ZIPs in the site: the colleague one is the one that is not the sample (tags up to v1.40.0 name it in Chinese).
    pick = "colleague=\"$(ls site/*.zip | grep -v '/vdr-review-sample.zip$')\""
    assert pick in jobs["release"] and 'cp "$colleague" assets/vdr-review-colleague.zip' in jobs["release"]
    assert pick.replace("site/", "_site/") in jobs["build"] and "vdr-review-colleague.zip vdr-review-sample.zip; do" in jobs["build"]
    assert "--verify-tag" in jobs["release"]
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "`vdr-review.html`" in readme and "`vdr-review-colleague.zip`" in readme
    assert "releases/latest/download/vdr-review-sample.zip" in readme


def test_release_tag_is_never_expanded_into_a_shell_script():
    workflow, head, _ = release_workflow()
    assert workflow.count("inputs.tag") == 1 and "RELEASE_TAG: ${{ inputs.tag || github.ref_name }}" in head
    assert set(re.findall(r"\$\{\{\s*(.*?)\s*\}\}", workflow)) == {
        "inputs.tag || github.ref_name", "env.RELEASE_TAG", "runner.temp", "steps.deployment.outputs.page_url", "github.token"}
    assert re.findall(r".*\$\{\{ env\.RELEASE_TAG \}\}.*", workflow) == ["          ref: refs/tags/${{ env.RELEASE_TAG }}"]


def test_release_uses_the_same_toolchain_as_ci_and_no_build_cache():
    ci = (ROOT / ".github/workflows/vdr-ci.yml").read_text(encoding="utf-8")
    workflow, _, _ = release_workflow()
    for pattern in (r'python-version: ".*"', r'node-version: ".*"', r"actions/checkout@\S+", r"actions/setup-python@\S+", r"actions/setup-node@\S+"):
        assert re.findall(pattern, ci) == re.findall(pattern, workflow), pattern
    # Both install FFmpeg through the same step, which gives up on a mirror that stops answering.
    step = "uses: ./.github/actions/packages\n        with:\n          packages: ffmpeg"  # and the fonts for the pictures of the manual
    assert step in ci.replace("\r\n", "\n") and step in workflow.replace("\r\n", "\n")
    action = (ROOT / ".github/actions/packages/action.yml").read_text(encoding="utf-8")
    assert "timeout -k 5 150 apt-get install --yes --no-install-recommends $PACKAGES" in action and "exit 1" in action
    assert not re.search(r"^\s*cache:", workflow, flags=re.M)


def test_a_released_version_is_never_overwritten_with_different_files():
    workflow, _, jobs = release_workflow()
    # Release files are never replaced; a re-run must rebuild the same bytes or stop before deploying.
    assert "--clobber" not in workflow
    build = jobs["build"]
    assert build.index("build.py --site _site") < build.index("gh release download") < build.index("upload-pages-artifact@")
    assert 'cmp "published/$f" "$built"' in build and "exit 1" in build
    assert "grep -qxF" in jobs["release"]
