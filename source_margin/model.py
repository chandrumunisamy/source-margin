from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.request import urlopen

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


REPO = "cross-encoder/nli-deberta-v3-xsmall"
REVISION = "a150876415327c80daeff35ca6f68f5ed8cf5c24"
FILES = (
    "config.json", "tokenizer.json", "onnx/model_quint8_avx2.onnx",
)
ROOT = Path(__file__).resolve().parents[1]
LABELS = ("supported", "contradicted", "insufficient")


class LocalNLI:
    def __init__(self, directory: Path):
        directory.mkdir(parents=True, exist_ok=True)
        for name in FILES:
            path = directory / Path(name).name
            if path.exists():
                continue
            with urlopen(f"https://huggingface.co/{REPO}/resolve/{REVISION}/{name}", timeout=90) as response:
                with NamedTemporaryFile(dir=directory, delete=False) as out:
                    pending = Path(out.name)
                    try:
                        shutil.copyfileobj(response, out)
                    except BaseException:
                        out.close()
                        pending.unlink(missing_ok=True)
                        raise
            pending.replace(path)
        config = json.loads((directory / "config.json").read_text("utf-8"))
        canonical = {"entailment": "supported", "contradiction": "contradicted", "neutral": "insufficient"}
        self.columns = {canonical[v.lower()]: int(k) for k, v in config["id2label"].items()}
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=384, strategy="longest_first")
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("[PAD]"), pad_token="[PAD]")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = min(4, os.cpu_count() or 1)
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(directory / Path(FILES[-1]).name), opts, providers=["CPUExecutionProvider"])
        self.input_names = {item.name for item in self.session.get_inputs()}

    def score(self, pairs: list[tuple[str, str]]) -> list[dict[str, float]]:
        results = []
        for offset in range(0, len(pairs), 8):
            batch = self.tokenizer.encode_batch(pairs[offset:offset + 8])
            values = {
                "input_ids": [x.ids for x in batch],
                "attention_mask": [x.attention_mask for x in batch],
                "token_type_ids": [x.type_ids for x in batch],
            }
            logits = self.session.run(None, {k: np.asarray(values[k], dtype=np.int64) for k in self.input_names})[0]
            exp = np.exp(logits - np.max(logits, axis=1, keepdims=True))
            probs = exp / exp.sum(axis=1, keepdims=True)
            results.extend({label: float(row[self.columns[label]]) for label in LABELS} for row in probs)
        return results


_lock = Lock()
_instance = None


def get_model() -> LocalNLI:
    global _instance
    with _lock:
        if _instance is None:
            _instance = LocalNLI(Path(os.environ.get("SOURCE_MARGIN_MODEL_DIR", ROOT / ".cache" / "model")))
        return _instance


if __name__ == "__main__":
    get_model()
    print(f"Ready: {REPO}@{REVISION}")
