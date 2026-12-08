"""Build a standalone Photoshop UXP installer from the packaged panel sources."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
plugin = root / "LayerOrganizerUXP"
manifest = json.loads((plugin / "manifest.json").read_text(encoding="utf-8"))
assert manifest["host"]["app"] == "PS" and (plugin / manifest["main"]).is_file()
output = root / "packages" / f"XiaoKuiHua-v{manifest['version']}-PS2022plus.ccx"
output.parent.mkdir(exist_ok=True)
with ZipFile(output, "w") as archive:
    for path in sorted(p for p in plugin.rglob("*") if p.is_file()):
        name = path.relative_to(plugin).as_posix()
        info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        archive.writestr(info, path.read_bytes())
with ZipFile(output) as archive:
    assert archive.testzip() is None
    assert json.loads(archive.read("manifest.json")) == manifest
print(output.name, output.stat().st_size)
