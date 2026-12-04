from pathlib import Path
import argparse
import base64
import hashlib
import secrets
import subprocess
import tempfile
import zipfile
from urllib.parse import unquote

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from lxml import etree

ROOT = Path(__file__).resolve().parents[1]
VERSION = "0.10.1"
COMPAT_SCRIPT = "LayerOrganizer-2018-2023.jsx"
README = ROOT / "LayerOrganizerCEP" / "README-CEP.md"


def checked(signer, *args):
    result = subprocess.run([str(signer), *map(str, args)], capture_output=True,
                            text=True, errors="replace", timeout=50)
    if result.returncode:
        raise RuntimeError(result.stdout.strip() or result.stderr.strip() or "Adobe signer failed")
    print(result.stdout.strip())


def verify_signed_contents(archive):
    namespace = {"ds": "http://www.w3.org/2000/09/xmldsig#"}
    root = etree.fromstring(archive.read("META-INF/signatures.xml"))
    signature = root.find("ds:Signature", namespace)
    info = signature.find("ds:SignedInfo", namespace)
    manifest = signature.find(".//ds:Manifest", namespace)
    reference = info.find("ds:Reference", namespace)
    assert reference.get("URI") == "#" + manifest.get("Id")

    def canonical(element):
        # The Adobe package signs each subtree with its inherited default namespace.
        return etree.tostring(element, method="c14n", exclusive=True, with_comments=False)

    def field(element, tag):
        return base64.b64decode(element.findtext("ds:" + tag, namespaces=namespace))

    certificate = x509.load_der_x509_certificate(field(signature.find(".//ds:X509Data", namespace), "X509Certificate"))
    methods = {namespace["ds"] + "rsa-sha1": hashes.SHA1,
               "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": hashes.SHA256}
    method = methods[info.find("ds:SignatureMethod", namespace).get("Algorithm")]
    certificate.public_key().verify(field(signature, "SignatureValue"), canonical(info), padding.PKCS1v15(), method())
    assert hashlib.sha256(canonical(manifest)).digest() == field(reference, "DigestValue")
    signed_paths = set()
    for item in manifest.findall("ds:Reference", namespace):
        path = unquote(item.get("URI"))
        assert hashlib.sha256(archive.read(path)).digest() == field(item, "DigestValue")
        signed_paths.add(path)
    assert signed_paths == {name for name in archive.namelist()
                            if not name.endswith("/") and name != "META-INF/signatures.xml"}
    print("Verified Adobe package signature and SHA-256 digests for all signed files.")


def build(signer, output):
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="lo-cep-") as folder:
        temp = Path(folder)
        panel = temp / "extension"
        for name in ("CSXS/manifest.xml", "index.html", "panel.js", "styles.css"):
            target = panel / name
            target.parent.mkdir(parents=True, exist_ok=True)
            text = (ROOT / "LayerOrganizerCEP" / name).read_text(encoding="utf-8-sig")
            target.write_bytes(text.encode("utf-8"))
        (panel / "icons").mkdir()
        for icon in sorted((ROOT / "LayerOrganizerUXP/icons").glob("panel-*.png")):
            (panel / "icons" / icon.name).write_bytes(icon.read_bytes())
        core = (ROOT / "LayerOrganizerJSX" / COMPAT_SCRIPT).read_text(encoding="utf-8-sig")
        bridge = (ROOT / "LayerOrganizerCEP/host/panel.jsx").read_text(encoding="utf-8-sig")
        include = f'#include "../../LayerOrganizerJSX/{COMPAT_SCRIPT}"'
        if bridge.count(include) != 1 or not core.startswith("#target photoshop\n"):
            raise ValueError("Could not assemble the Photoshop host script")
        (panel / "host").mkdir()
        bundled = bridge.replace(include, core.split("\n", 1)[1])
        (panel / "host/panel.jsx").write_bytes(bundled.encode("utf-8-sig"))

        password = secrets.token_urlsafe(24)
        certificate = temp / "signing.p12"
        checked(signer, "-selfSignedCert", "ZZ", "Release", "Layer Organizer Project",
                "Layer Organizer", password, certificate, "-validityDays", 1095)
        zxp = temp / "LayerOrganizerCEP.zxp"
        checked(signer, "-sign", panel, zxp, certificate, password)
        with zipfile.ZipFile(zxp) as signed:
            assert signed.testzip() is None
            for path in panel.rglob("*"):
                if path.is_file():
                    assert signed.read(path.relative_to(panel).as_posix()) == path.read_bytes()
            verify_signed_contents(signed)

        digest = hashlib.sha256(zxp.read_bytes()).hexdigest()
        installer = (ROOT / "installer/install-cep.cmd.in").read_text(encoding="utf-8")
        assert installer.count("@ZXP_SHA256@") == 1
        installer = installer.replace("@ZXP_SHA256@", digest).replace("@VERSION@", VERSION)
        release = output / f"Photoshop-Layer-Organizer-v{VERSION}-CEP-2018-2020-Windows.zip"
        with zipfile.ZipFile(release, "w", compression=zipfile.ZIP_DEFLATED) as package:
            package.write(zxp, zxp.name)
            package.writestr("Install-LayerOrganizer-CEP.cmd", installer.replace("\n","\r\n").encode("utf-8"))
            package.writestr("README.md", README.read_text(encoding="utf-8").encode("utf-8-sig"))
            package.writestr(COMPAT_SCRIPT, core.encode("utf-8-sig"))
        with zipfile.ZipFile(release) as package:
            assert package.testzip() is None
        print(release)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--signer", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    build(args.signer.resolve(), args.output.resolve())
