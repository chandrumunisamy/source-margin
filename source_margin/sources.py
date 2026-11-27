from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
import re
from threading import RLock

import pymupdf


MAX_PAGES = 120
DATA = Path(__file__).resolve().parents[1] / "data"
BOUNDARY = re.compile(r"""[.!?](?:["'”’\)])?(?=\s+\S|$)""")
ABBREVIATION = re.compile(r"\b(?:U\.S|U\.K|e\.g|i\.e|Fig|No|Dr|Mr|Ms|vs|et al)\.$", re.I)
PDF_LOCK = RLock()


def sentences(text: str):
    start = 0
    for match in BOUNDARY.finditer(text):
        if not ABBREVIATION.search(text[max(start, match.end() - 12):match.end()]):
            yield start, match.end()
            start = match.end()
    if text[start:].strip():
        yield start, len(text)


def draft_claims(draft: str) -> list[str]:
    # Preserve every nonblank draft sentence, including malformed or nonfactual input.
    return [line[a:b].strip() for line in draft.splitlines() if line.strip()
            for a, b in sentences(line) if line[a:b].strip()]


@dataclass(frozen=True)
class Passage:
    source: str
    title: str
    page: int
    quote: str
    boxes: tuple[tuple[float, float, float, float], ...]

    def public(self) -> dict:
        return {
            "source": self.source, "title": self.title, "page": self.page,
            "quote": self.quote, "boxes": self.boxes,
        }


def extract_pdf(blob: bytes, source: str, title: str, pages: list[int] | None = None) -> list[Passage]:
    passages = []
    with PDF_LOCK, pymupdf.open(stream=blob, filetype="pdf") as doc:
        if doc.needs_pass:
            raise ValueError(f"{title} is password protected.")
        if not doc.page_count or doc.page_count > MAX_PAGES:
            raise ValueError(f"{title} must have 1–{MAX_PAGES} pages.")
        for index in pages if pages is not None else range(doc.page_count):
            page = doc[index]
            blocks = defaultdict(list)
            for word in page.get_text("words"):
                blocks[word[5]].append(word)
            for block in blocks.values():
                quote = ""
                positioned = []
                join_next = False
                for word in block:
                    if quote and not join_next:
                        quote += " "
                    start = len(quote)
                    join_next = word[4].endswith("\u00ad")
                    quote += word[4].removesuffix("\u00ad")
                    positioned.append((start, len(quote), word))
                for start, end in sentences(quote):
                    candidate = quote[start:end].strip()
                    if not 5 <= len(candidate.split()) <= 100:
                        continue
                    lines = {}
                    for left, right, word in positioned:
                        if right <= start or left >= end:
                            continue
                        rect = pymupdf.Rect(word[:4]) * page.rotation_matrix
                        lines[word[6]] = lines.get(word[6], pymupdf.Rect()) | rect
                    width, height = page.rect.width, page.rect.height
                    boxes = tuple(
                        tuple(round(max(0, min(1, n / scale)), 5)
                              for n, scale in zip(rect, (width, height, width, height)))
                        for rect in lines.values()
                    )
                    passages.append(Passage(source, title, index + 1, candidate, boxes))
    if not passages:
        raise ValueError(f"{title} has no usable text. Choose a searchable PDF with running prose.")
    return passages


def render_page(blob: bytes, number: int) -> bytes:
    with PDF_LOCK, pymupdf.open(stream=blob, filetype="pdf") as doc:
        if not 1 <= number <= doc.page_count:
            raise IndexError
        page = doc[number - 1]
        scale = min(1360 / max(page.rect.width, page.rect.height), 2.0)
        return page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False, annots=False).tobytes("png")
