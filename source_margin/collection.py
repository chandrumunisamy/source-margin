from functools import lru_cache
import json

from .review import LexicalIndex
from .sources import DATA, extract_pdf


@lru_cache(maxsize=1)
def manifest() -> dict:
    return {entry["id"]: entry for entry in json.loads((DATA / "sources.json").read_text("utf-8"))}


def source_pdf(source: str):
    return DATA / "census" / f"p60-{source}.pdf"


def publication(source: str):
    return f'https://www2.census.gov/library/publications/{manifest()[source]["year"]}/demo/p60-{source}.pdf'


@lru_cache(maxsize=2)
def corpus(split: str) -> LexicalIndex:
    return LexicalIndex([
        p for source, info in manifest().items() if info["split"] == split
        for p in extract_pdf(source_pdf(source).read_bytes(), source, info["title"], list(range(6, 10)))
    ])
