from pathlib import Path
import zipfile


VERSION = "0.9.0"
SCRIPT = "LayerOrganizer-2018-2023.jsx"
GUIDE = "README-2018-2023.md"
HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "LayerOrganizerJSX"
OUTPUT = HERE.parent / "dist" / f"Photoshop-Layer-Organizer-v{VERSION}-2018-2023.zip"


def build():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", compression=zipfile.ZIP_DEFLATED) as package:
        for filename in (SCRIPT, GUIDE):
            contents = (SOURCE / filename).read_text(encoding="utf-8-sig")
            package.writestr(filename, contents.encode("utf-8-sig"))
    with zipfile.ZipFile(OUTPUT) as package:
        if package.testzip() is not None:
            raise ValueError("兼容版压缩包校验失败。")
    print(OUTPUT)


if __name__ == "__main__":
    build()
