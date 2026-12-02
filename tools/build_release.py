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


def build(output_dir):
    manifest = json.loads((PLUGIN / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("manifest.json 的版本号需要使用主版本.次版本.修订版本。")
    if manifest["id"] != "com.layerorganizer.photoshop.uxp":
        raise ValueError("插件 ID 必须与已发布版本一致。")

    files = {
        path.relative_to(PLUGIN).as_posix(): path.read_bytes()
        for path in sorted(PLUGIN.rglob("*")) if path.is_file()
    }
    if len(files) != 10 or any(
        not re.fullmatch(r"index\.html|main\.js|manifest\.json|styles\.css|icons/[a-z0-9@-]+\.png", name)
        for name in files
    ):
        raise ValueError("插件文件清单有变化，请同步检查 Windows 安装器。")

    payload = io.BytesIO()
    with zipfile.ZipFile(payload, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)

    template = (ROOT / "installer" / "windows.cmd.in").read_text(encoding="utf-8")
    if template.count("@PLUGIN_VERSION@") != 1 or template.count("@@LO_PAYLOAD@@") != 1:
        raise ValueError("安装器模板缺少版本号或内嵌文件标记。")
    script = template.replace("@PLUGIN_VERSION@", version)
    script += "\n".join(textwrap.wrap(base64.b64encode(payload.getvalue()).decode("ascii"), 76)) + "\n"

    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / f"Photoshop-Layer-Organizer-UXP-v{version}-C-Drive.zip"
    installer_name = f"Install-LayerOrganizer-{version}-C-Drive.cmd"
    readme = (
        f"整理图层 v{version}｜Windows C 盘安装版\n\n"
        "保存当前 PSD 并退出 Photoshop。解压 ZIP 后双击 "
        f"{installer_name}。\n"
        f"看到 INSTALLED {version} 后重启 Photoshop，打开「增效工具 → 整理图层」。\n\n"
        "面板右侧的滚动条可拖动，也可用鼠标滚轮。\n"
        "展开分组操作下方的「批量命名」，可以预览并应用选中图层的新名称。\n"
        "应用分组后，可通过「定位新组」在 Photoshop 图层面板里找到它。\n"
    )
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as package:
        package.writestr(installer_name, script.replace("\n", "\r\n").encode("utf-8"))
        package.writestr("README-UXP.txt", readme.replace("\n", "\r\n").encode("utf-8-sig"))
        for name, data in files.items():
            package.writestr("LayerOrganizerUXP/" + name, data)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="打包 Photoshop「整理图层」的 Windows C 盘安装版。")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    print(build(args.output_dir))
