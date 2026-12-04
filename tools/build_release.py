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
    template = (ROOT / "installer/windows.cmd.in").read_text(encoding="utf-8")
    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / f"Photoshop-Layer-Organizer-v{version}-Windows.zip"
    cep = output_dir / f"Photoshop-Layer-Organizer-v{version}-CEP-2018-2020-Windows.zip"
    if not cep.exists():
        raise ValueError("先运行 build_cep_release.py 生成同版本的签名 CEP 包。")
    expected = {"main.js", "actions.js", "manifest.json", "index.html", "styles.css",
                *[f"icons/{name}{scale}.png" for name in ("panel-dark","panel-light","plugin") for scale in ("","@2x")]}
    if set(files) != expected:
        raise ValueError("安装文件不完整。")
    temp = output.with_suffix(".tmp")
    with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED) as package:
        for legacy in (False, True):
            family = "2021" if legacy else "2022plus"
            folder = "LayerOrganizerUXP" + ("2021" if legacy else "")
            target = dict(manifest)
            if legacy:
                target["id"] += ".ps22"
                target["host"] = {"app":"PS","minVersion":"22.0.0","maxVersion":"22.99.99","data":{"apiVersion":1}}
            files["manifest.json"] = json.dumps(target,ensure_ascii=False,indent=2).encode("utf-8")
            payload = io.BytesIO()
            with zipfile.ZipFile(payload,"w",compression=zipfile.ZIP_DEFLATED) as archive:
                for name, data in files.items():
                    archive.writestr(name,data)
            script = template.replace("@PLUGIN_VERSION@",version).replace("@PLUGIN_ID@",target["id"]).replace("@DESTINATION@",folder)
            script += "\n".join(textwrap.wrap(base64.b64encode(payload.getvalue()).decode("ascii"),76)) + "\n"
            package.writestr(f"UXP/Install-{family}.cmd",script.replace("\n","\r\n").encode("utf-8"))
        with zipfile.ZipFile(cep) as signed:
            for name in ("Install-LayerOrganizer-CEP.cmd","LayerOrganizerCEP.zxp","LayerOrganizer-2018-2023.jsx"):
                package.writestr("CEP/"+name,signed.read(name))
        entry = (ROOT / "installer/install-windows.cmd").read_text(encoding="utf-8")
        package.writestr("Install-Windows.cmd",entry.replace("\n","\r\n").encode("ascii"))
        package.writestr("README.txt",(ROOT / "installer/README-Windows.txt").read_text(encoding="utf-8").encode("utf-8-sig"))
    temp.replace(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="打包 Photoshop「整理图层」的 Windows C 盘安装版。")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    print(build(args.output_dir))
