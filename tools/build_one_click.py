"""Build the offline Windows installer from the published packages (stdlib only)."""
import base64
import hashlib
import io
import json
from pathlib import Path
import textwrap
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = ROOT / "packages"
SOURCE = ROOT / "installer"


def build():
    with ZipFile(PACKAGES / "Photoshop-Layer-Organizer-v0.17.4-PS2021-Windows.zip") as old:
        script = old.read("Install-Windows.cmd").decode("utf-8-sig")
        legacy = base64.b64decode(script.rsplit("@@LO_PAYLOAD@@", 1)[1])
    modern = (PACKAGES / "XiaoKuiHua-v0.18.2-PS2022plus.ccx").read_bytes()
    template = (SOURCE / "windows-one-click.cmd.in").read_text(encoding="utf-8")
    program = "\n".join((SOURCE / name).read_text(encoding="utf-8") for name in ("one-click.js", "windows-host.js"))
    program += "\nWScript.Quit(main());"
    # WSH source encoding follows the Windows system locale. Keep it ASCII on disk.
    template = template.replace("@PROGRAM@", "".join(ch if ord(ch) < 128 else "\\u%04x" % ord(ch) for ch in program))
    for family, data, files, api in (("LEGACY", legacy, 63, 1), ("MODERN", modern, 94, 2)):
        with ZipFile(io.BytesIO(data)) as z:
            assert z.testzip() is None and len(set(z.namelist())) == len(z.namelist()) == files
            assert json.loads(z.read("manifest.json"))["host"]["data"]["apiVersion"] == api
            assert all(name.isascii() for name in z.namelist())
        template = template.replace("@" + family + "_HASH@", hashlib.sha256(data).hexdigest())
        template = template.replace("@" + family + "_DATA@", "\n".join(textwrap.wrap(base64.b64encode(data).decode(), 96)))
    out = PACKAGES / "Install-XiaoKuiHua-Windows.cmd"
    out.write_bytes(template.replace("\n", "\r\n").encode("ascii"))
    print(out.name, out.stat().st_size)


if __name__ == "__main__":
    build()
