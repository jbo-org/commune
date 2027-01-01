import hashlib
import pathlib
import shutil
import subprocess
import tempfile


ROOT = pathlib.Path(__file__).resolve().parents[3]
JBO = ROOT.parent / "compiler" / "build" / "jbo"
if not JBO.is_file():
    _found = shutil.which("jbo")
    if _found:
        JBO = pathlib.Path(_found)


CASES = [
    (256, b"", []),
    (256, b"abc", [1, 2]),
    (256, bytes(range(63)), [63]),
    (256, bytes(range(64)), [64]),
    (256, bytes(range(65)), [65]),
    (224, bytes((i * 37) & 255 for i in range(8193)), [4096, 4096, 1]),
]


def assemble(bitsize, chunks):
    lines = [
        (ROOT / "packages/bytes/buffers.jbo").read_text(),
        (ROOT / "packages/crypto/sha/words.jbo").read_text(),
        f"bitsize = {bitsize}.",
        "shaOperation = 1.",
    ]
    lines.append((ROOT / "packages/crypto/sha/pure-32.jbo").read_text())

    position = 0
    for chunk_size in chunks:
        chunk = CASE_DATA[position:position + chunk_size]
        position += chunk_size
        lines.append(f"shaOperation = 2.")
        lines.append(f"size = {len(chunk)}.")
        for index, octet in enumerate(chunk):
            lines.append(f"source[{index}] = {octet}.")
        lines.append((ROOT / "packages/crypto/sha/pure-32.jbo").read_text())

    lines.append("shaOperation = 3.")
    lines.append((ROOT / "packages/crypto/sha/pure-32.jbo").read_text())
    lines.append((ROOT / "tests/crypto/output.jbo").read_text())
    return "\n".join(lines)


for BITSIZE, CASE_DATA, CHUNK_SIZES in CASES:
    source = assemble(BITSIZE, CHUNK_SIZES)
    with tempfile.TemporaryDirectory() as directory:
        fixture = pathlib.Path(directory) / "incremental.jbo"
        fixture.write_text(source)
        result = subprocess.run(
            [JBO, "--run", "--no-loop-limit", fixture],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
        )

    lines = result.stdout.splitlines()
    if lines[:2] != ["true", str(BITSIZE // 8)]:
        raise SystemExit(f"unexpected JBO result: {lines[:5]!r}")
    actual = bytes(int(value) for value in lines[2:])
    name = "sha224" if BITSIZE == 224 else "sha256"
    expected = hashlib.new(name, CASE_DATA).digest()
    if actual != expected:
        raise SystemExit(
            f"{name} incremental mismatch: got {actual.hex()}, "
            f"expected {expected.hex()}"
        )

print("incremental SHA-224/SHA-256 boundary checks passed")
