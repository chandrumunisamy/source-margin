"""Export a GitHub Pages demo from the app, Census corpus, and saved evaluation."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
from urllib.request import urlopen

import onnxruntime

from source_margin.app import STATIC, demo, evaluation
from source_margin.collection import corpus, manifest, source_pdf
from source_margin.model import REPO, REVISION
from source_margin.sources import render_page


WEB = Path(__file__).resolve().parent
MODEL = {
    "config.json": "8d9f07bf7ba54a6fc3b1962483056f94c39dcf188db4cf61843e1c88f94b2342",
    "tokenizer.json": "5124ef2ead1a10a717703bc436de7f353da76d6340e4587719b42b1693707964",
    "tokenizer_config.json": "f3eecd07c370ef0bf7dd3780d3cd68cf9c8b00c267e21a208ddcd8f82bfec1a6",
    "onnx/model_quint8_avx2.onnx": "21b14751a95520953bfcc607ceeb617de7cbeaeb6d60f4c8966716c743985337",
}


def model_asset(name, expected, out):
    dest = out / "models" / "deberta" / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    cache = Path(os.environ.get("SOURCE_MARGIN_MODEL_DIR", ".cache/model")) / Path(name).name
    if dest.exists() and sha256(dest.read_bytes()).hexdigest() == expected:
        return
    if cache.exists():
        data = cache.read_bytes()
    else:
        with urlopen(f"https://huggingface.co/{REPO}/resolve/{REVISION}/{name}", timeout=120) as response:
            data = response.read()
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"Invalid checksum for {name}")
    dest.write_bytes(data)


def build(out):
    static = out / "static"
    shutil.copytree(STATIC, static, dirs_exist_ok=True, ignore=shutil.ignore_patterns("index.html"))
    for name in ("transport.js", "review-worker.js", "review-core.js", "pdf-sources.js"):
        shutil.copyfile(WEB / name, static / name)
    vendor = static / "vendor"
    vendor.mkdir(exist_ok=True)
    transformers = WEB / "node_modules/@huggingface/transformers"
    for name in ("transformers.min.js", "ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.mjs"):
        shutil.copyfile(transformers / "dist" / name, vendor / name)
    shutil.copyfile(transformers / "LICENSE", vendor / "transformers-LICENSE")
    for name in ("LICENSE", "ThirdPartyNotices.txt"):
        shutil.copyfile(Path(onnxruntime.__file__).parent / name, vendor / f"onnxruntime-{name}")
    pdfjs = WEB / "node_modules/pdfjs-dist"
    pdf_assets = vendor / "pdfjs"
    pdf_assets.mkdir(exist_ok=True)
    for name in ("pdf.min.mjs", "pdf.worker.min.mjs"):
        shutil.copyfile(pdfjs / "build" / name, pdf_assets / name)
    shutil.copyfile(pdfjs / "LICENSE", pdf_assets / "LICENSE")
    for name in ("cmaps", "standard_fonts", "wasm"):
        shutil.copytree(pdfjs / name, pdf_assets / name, dirs_exist_ok=True)
    # GitHub project sites are hosted below a repository-specific URL prefix.
    html = (STATIC / "index.html").read_text("utf-8").replace('"/static/', '"./static/')
    html = html.replace('"/api/evaluation"', '"./evaluation.json"')
    (out / "index.html").write_text(html, encoding="utf-8")
    css = static / "style.css"
    css.write_text(css.read_text("utf-8").replace('"/static/', '"./'), encoding="utf-8")
    report = evaluation()
    for name, payload in (
        ("demo", demo()),
        ("evaluation", report),
        ("corpus", {"passages": [p.public() for p in corpus("holdout").passages], "policy": report["policy"]}),
    ):
        (out / f"{name}.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for name in ("sources", "pages"):
        (out / name).mkdir(exist_ok=True)
    for source, entry in manifest().items():
        if entry["split"] != "holdout":
            continue
        pdf = source_pdf(source)
        shutil.copyfile(pdf, out / "sources" / pdf.name)
        blob = pdf.read_bytes()
        for page in range(7, 11):
            (out / "pages" / f"{source}-{page}.png").write_bytes(render_page(blob, page))
    with ThreadPoolExecutor(max_workers=len(MODEL)) as pool:
        futures = [pool.submit(model_asset, name, checksum, out) for name, checksum in MODEL.items()]
        for future in futures:
            future.result()
    (out / ".nojekyll").touch()
    print(f"Built demo in {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output.resolve())
