from pathlib import Path
import argparse
import base64
import io
import json
import re
import textwrap
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "LayerOrganizerUXP"


def add_file(archive, name, data):
    info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, data)


def windows_script(text):
    return text.replace("\n", "\r\n").encode("utf-8")


def package_zip(path, entries):
    temp = path.with_suffix(".tmp")
    with zipfile.ZipFile(temp, "w") as archive:
        for name, data in entries.items():
            add_file(archive, name, data)
    temp.replace(path)


def build(output_dir):
    manifest = json.loads((PLUGIN / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("manifest.json 的版本号需要使用主版本.次版本.修订版本。")
    if manifest["id"] != "com.layerorganizer.photoshop.uxp":
        raise ValueError("插件 ID 必须与已发布版本一致。")

    files = {path.relative_to(PLUGIN).as_posix(): path.read_bytes()
             for path in sorted(PLUGIN.rglob("*")) if path.is_file()}
    expected = {"main.js", "actions.js", "panel.js", "model.js", "naming.js", "resource.js", "selection.js", "visibility.js", "quick-preview.js", "focus.js", "preview-fx.js", "native-proof.js", "grouping.js", "cleanup.js", "clean-panel.js", "metadata.js",
                "manifest.json", "index.html", "styles.css", "icons/checkerboard.png"}
    expected.update(f"icons/{name}{scale}.png" for name in ("panel-dark", "panel-light", "plugin") for scale in ("", "@2x"))
    expected.update(f"icons/clean-{name}.png" for name in ("empty", "folders", "nested", "meta"))
    expected.update(f"icons/{name}.png" for name in ("folder", "lock-open", "lock-closed", "caret-open", "caret-closed"))
    icons = ('layers','clean','fit','box-empty','box-check','box-partial','folder','caret-open','caret-closed',
             'lock-open','lock-closed','lock-transparency','layer-image','layer-text','layer-effects','locate','rename','group-add','drag')
    expected.update(f"icons/{name}.png" for name in icons)
    expected.update(f"icons/{name}-{skin}.png" for name in ('box-empty','box-check','box-partial','layers','clean')
                    for skin in ('ice','amber','mist'))
    expected.update({"Styles/fonts.css", "Styles/theme.css", "Fonts/Reference-Regular.woff",
                     "Fonts/Reference-Bold.woff", "Fonts/LICENSE.txt", "icons/check-disabled.png", "icons/clip.png"})
    if set(files) != expected:
        raise ValueError("安装文件列表不完整。")

    template = (ROOT / "installer/windows.cmd.in").read_text(encoding="utf-8")
    entry = (ROOT / "installer/install-windows.cmd").read_text(encoding="utf-8")
    readme = (ROOT / "installer/README-Windows.txt").read_text(encoding="utf-8").encode("utf-8-sig")
    output_dir.mkdir(parents=True, exist_ok=True)
    prefix = f"Photoshop-Layer-Organizer-v{version}"
    combined = {"Install-Windows.cmd": windows_script(entry.replace("@VERSION@", version)), "README.txt": readme}
    for family in ("2021", "2022plus"):
        target = dict(manifest)
        folder = "LayerOrganizerUXP"
        if family == "2021":
            target["id"] += ".ps22"
            target["host"] = {"app": "PS", "minVersion": "22.0.0", "maxVersion": "22.99.99", "data": {"apiVersion": 1}}
            folder += "2021"
        family_files = dict(files)
        family_files["manifest.json"] = json.dumps(target, ensure_ascii=False, indent=2).encode("utf-8")
        api = target["host"]["data"]["apiVersion"]
        marker = b'data-api-version="2"'
        if files["index.html"].count(marker) != 1:
            raise ValueError("面板缺少 Photoshop API 版本配置。")
        family_files["index.html"] = files["index.html"].replace(marker, f'data-api-version="{api}"'.encode("ascii"))
        payload = io.BytesIO()
        with zipfile.ZipFile(payload, "w") as archive:
            for name, data in family_files.items():
                add_file(archive, name, data)
        script = template.replace("@PLUGIN_VERSION@", version).replace("@PLUGIN_ID@", target["id"]).replace("@DESTINATION@", folder)
        script = script.replace("@EXPECTED_FILES@", ", ".join("'" + name + "'" for name in sorted(expected)))
        script += "\n".join(textwrap.wrap(base64.b64encode(payload.getvalue()).decode("ascii"), 76)) + "\n"
        script_bytes = windows_script(script)
        combined[f"UXP/Install-{family}.cmd"] = script_bytes
        package_zip(output_dir / f"{prefix}-PS{family}-Windows.zip", {"Install-Windows.cmd": script_bytes, "README.txt": readme})
    output = output_dir / f"{prefix}-UXP-Windows.zip"
    package_zip(output, combined)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="生成 Photoshop「整理图层」的 Windows 安装包。")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    print(build(args.output_dir))
