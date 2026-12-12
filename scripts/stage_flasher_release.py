"""Stage the published firmware archive for the stable Web Flasher option."""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


repository, output = sys.argv[1:]
site = Path(output)
releases = json.loads(subprocess.check_output(["gh", "api", f"repos/{repository}/releases"]))
for release in sorted(releases, key=lambda value: value["published_at"] or "", reverse=True):
    tag = release["tag_name"]
    if release["draft"] or not re.fullmatch(r"v[0-9][0-9A-Za-z.-]*", tag):
        continue
    filename = f"xiao-firmware-esp32s3-us-{tag}.zip"
    asset = next((item for item in release["assets"] if item["name"] == filename), None)
    if asset is not None:
        break
else:
    sys.exit(0)

files = ("bootloader.bin", "partition-table.bin", "ota_data_initial.bin", "xiao_halow_gateway.bin")
offsets = (0, 0x8000, 0x10000, 0x20000)
with TemporaryDirectory() as tmp:
    archive = Path(tmp, filename)
    subprocess.run(["gh", "release", "download", tag, "--repo", repository,
                    "--pattern", filename, "--dir", tmp], check=True)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if asset["digest"] != f"sha256:{digest}":
        raise ValueError(f"Firmware archive checksum mismatch for {tag}")

    with ZipFile(archive) as source:
        manifest = json.loads(source.read("manifest.json"))
        provenance = json.loads(source.read("build-provenance.json"))
        expected = [{"chipFamily": "ESP32-S3", "parts": [
            {"path": name, "offset": offset} for name, offset in zip(files, offsets)
        ]}]
        if manifest["version"] != tag or manifest["builds"] != expected:
            raise ValueError(f"Unexpected flash layout for {tag}")

        destination = site / "builds" / tag
        destination.mkdir(parents=True, exist_ok=True)
        for name in (*files, "manifest.json", "build-provenance.json"):
            (destination / name).write_bytes(source.read(name))

commit = provenance["commit"]
(site / "published-release.json").write_text(json.dumps({
    "id": tag, "version": tag, "sha": commit[:7], "fullSha": commit,
    "date": release["published_at"], "title": release["name"], "isRelease": True,
    "manifest": f"builds/{tag}/manifest.json", "idfVersion": provenance["esp_idf"],
    "target": "esp32s3", "dirty": False,
}, indent=2) + "\n")
