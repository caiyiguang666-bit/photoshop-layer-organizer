"""Build one self-contained ExtendScript installer from the two official release packages."""
import base64
import io
import json
from pathlib import Path
import textwrap
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = ROOT / "packages"
LEGACY = PACKAGES / "Photoshop-Layer-Organizer-v0.17.4-PS2021-Windows.zip"
MODERN = PACKAGES / "XiaoKuiHua-v0.18.2-PS2022plus.ccx"
OUT = PACKAGES / "XiaoKuiHua-AutoDetect-Windows.jsx"


def package(archive, folder, label, expected_id, expected_version, minimum):
    assert archive.testzip() is None
    manifest = json.loads(archive.read("manifest.json"))
    assert (manifest["id"], manifest["version"], manifest["host"]["minVersion"]) == (expected_id, expected_version, minimum)
    names = archive.namelist()
    assert len(names) == len(set(names))
    files = []
    for name in sorted(names, key=lambda name: (name == "manifest.json", name)):
        assert all(part not in ("", ".", "..") for part in name.split("/")) and not any(c in name for c in ":\\")
        data = archive.read(name)
        chunks = textwrap.wrap(base64.b64encode(data).decode(), 1024)
        files.append([name, len(data), chunks])
    return dict(folder=folder, label=label, id=expected_id, version=expected_version, files=files)


def build():
    with ZipFile(LEGACY) as old:
        script = old.read("Install-Windows.cmd").decode("utf-8-sig")
        payload = base64.b64decode(script.rsplit("@@LO_PAYLOAD@@", 1)[1])
    prefix = "com.layerorganizer.photoshop.uxp"
    with ZipFile(io.BytesIO(payload)) as old, ZipFile(MODERN) as new:
        packages = {
            "legacy": package(old, "LayerOrganizerUXP2021", "Photoshop 2021 兼容版", prefix + ".ps22", "0.17.4", "22.0.0"),
            "modern": package(new, "LayerOrganizerUXP", "Photoshop 2022 及以上版", prefix, "0.18.2", "23.0.0"),
        }
    template = (ROOT / "installer/install-detected.jsx.in").read_text(encoding="utf-8")
    discovery = (ROOT / "installer/detect-photoshop.jsxinc").read_text(encoding="utf-8")
    encoded = json.dumps(packages, ensure_ascii=False, indent=1)
    OUT.write_text(template.replace("__DISCOVERY__", discovery).replace("__PACKAGES__", encoded), encoding="utf-8-sig")
    print(OUT.name, OUT.stat().st_size)


if __name__ == "__main__":
    build()
