"""Local API for generating reviewable Japanese lyric readings with SudachiPy.

The optional DeepSeek routes deliberately live here, rather than in the Vite
client: server-side keys are never returned to browsers. User-supplied keys
are used only for the current request and are never persisted by the server. AI output is advisory only;
the learner remains in control of every reading correction.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
import unicodedata
from collections import defaultdict, deque
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sudachipy import dictionary, tokenizer
from ai_provider import Provider, default_provider, provider_from_request, request_json
from artwork_sources import fetch_artwork_image, search_artwork_candidates


load_dotenv(Path(os.getenv("UTA_ENV_FILE", str(Path(__file__).with_name(".env")))))


# The optional Tomoshi database is kept beside the API rather than embedded in
# the client bundle.  It supplies local Chinese definitions for ordinary words,
# while Sudachi remains responsible for segmentation and readings.
TOMOSHI_DB_PATH = Path(os.getenv("UTA_TOMOSHI_DB", str(Path(__file__).with_name("data") / "tomoshi-dict-open.db")))
TOMOSHI_LOCAL = threading.local()


def tomoshi_is_available() -> bool:
    return TOMOSHI_DB_PATH.is_file()


def get_tomoshi_connection() -> sqlite3.Connection | None:
    """Return one read-only SQLite connection per worker thread."""
    if not tomoshi_is_available():
        return None
    connection = getattr(TOMOSHI_LOCAL, "connection", None)
    if connection is None:
        database_uri = f"{TOMOSHI_DB_PATH.resolve().as_uri()}?mode=ro"
        connection = sqlite3.connect(database_uri, uri=True)
        TOMOSHI_LOCAL.connection = connection
    return connection


def reading_matches_entry(entry_data: str, reading: str) -> bool:
    """Prefer a homograph whose registered kana agrees with Sudachi's reading."""
    if not reading:
        return False
    try:
        kana_forms = json.loads(entry_data).get("kana", [])
    except (TypeError, json.JSONDecodeError):
        return False
    return any(
        isinstance(item, dict) and kata_to_hira(str(item.get("text", ""))) == reading
        for item in kana_forms
    )


TOMOSHI_POS_HINTS = {
    "代名詞": ("pronoun",),
    "助詞": ("particle",),
    "助動詞": ("auxiliary", "copula"),
    "接続詞": ("conjunction",),
    "感動詞": ("interjection",),
    "接頭辞": ("prefix",),
    "接尾辞": ("suffix",),
    "連体詞": ("pre-noun", "adjectival"),
    "形状詞": ("adjectival",),
    "形容詞": ("adjective",),
    "副詞": ("adverb",),
    "動詞": ("verb",),
    "名詞": ("noun",),
}


def entry_matches_sudachi_pos(entry_data: str, sudachi_pos: str) -> bool:
    """Disambiguate kana homographs such as の (particle) versus 野 (field)."""
    hints = next((value for label, value in TOMOSHI_POS_HINTS.items() if label in sudachi_pos), ())
    if not hints:
        return False
    try:
        senses = json.loads(entry_data).get("senses", [])
    except (TypeError, json.JSONDecodeError):
        return False
    labels = " ".join(
        str(label).lower()
        for sense in senses if isinstance(sense, dict)
        for label in sense.get("pos", [])
    )
    return any(hint in labels for hint in hints)


def extract_chinese_meaning(definition_data: str | None) -> str:
    """Extract a compact, learner-friendly gloss from Tomoshi's zh_defs JSON."""
    if not definition_data:
        return ""
    try:
        senses = json.loads(definition_data).get("senses", {})
    except (TypeError, json.JSONDecodeError):
        return ""
    if not isinstance(senses, (dict, list)):
        return ""
    sense_values = senses.values() if isinstance(senses, dict) else senses
    for sense in sense_values:
        if not isinstance(sense, dict):
            continue
        for gloss in sense.get("glosses", []):
            text = gloss.get("text", "").strip() if isinstance(gloss, dict) else ""
            if text:
                return text
    return ""


@lru_cache(maxsize=20_000)
def lookup_tomoshi_word(candidates: tuple[str, ...], reading: str, sudachi_pos: str) -> dict[str, Any] | None:
    """Find the most useful common Chinese definition for a parsed token."""
    connection = get_tomoshi_connection()
    if connection is None:
        return None

    query = """
        SELECT e.is_common, f.is_common, z.data, e.data, COALESCE(freq.rank, 999999)
        FROM forms AS f
        JOIN entries AS e ON e.id = f.entry_id
        LEFT JOIN zh_defs AS z ON z.entry_id = e.id AND z.locale = 'zh-CN'
        LEFT JOIN freq_rank AS freq ON freq.entry_id = e.id
        WHERE f.text = ?
        ORDER BY e.is_common DESC, f.is_common DESC, COALESCE(freq.rank, 999999) ASC
        LIMIT 12
    """
    for candidate in candidates:
        try:
            rows = connection.execute(query, (candidate,)).fetchall()
        except sqlite3.Error:
            return None
        if not rows:
            continue
        reading_rows = [row for row in rows if reading_matches_entry(row[3], reading)]
        pos_rows = [row for row in (reading_rows or rows) if entry_matches_sudachi_pos(row[3], sudachi_pos)]
        for row in pos_rows or reading_rows or rows:
            meaning = extract_chinese_meaning(row[2])
            if meaning:
                return {"meaning": meaning, "examples": []}
    return None


# A compact local vocabulary improves the first-use experience. Sudachi still
# supplies readings and grammar metadata for arbitrary lyrics.
WORD_LEXICON = {
    "夢": {"meaning": "梦；梦想", "examples": ["夢を見る：做梦", "夢が叶う：梦想实现"]},
    "忘れる": {"meaning": "忘记；遗忘", "examples": ["名前を忘れる：忘记名字", "忘れられない：无法忘记"]},
    "物": {"meaning": "东西；物品", "examples": ["忘れ物：遗忘的物品", "物語：故事"]},
    "取る": {"meaning": "拿；取；获得", "examples": ["手に取る：拿在手中", "写真を撮る：拍照"]},
    "帰る": {"meaning": "回去；返回", "examples": ["家に帰る：回家", "元に帰る：回到原状"]},
    "夜": {"meaning": "夜晚", "examples": ["夜中：深夜", "夜が明ける：天亮"]},
    "言う": {"meaning": "说；表达", "examples": ["そう言う：那样说", "言えない：不说"]},
    "見る": {"meaning": "看；观看；尝试", "examples": ["夢を見る：做梦", "見てみる：试着看看"]},
    "会う": {"meaning": "见面；相遇", "examples": ["友達に会う：见朋友", "また会おう：下次再见"]},
    "君": {"meaning": "你（较亲近的称呼）", "examples": ["君のこと：关于你", "君と：和你一起"]},
    "夏": {"meaning": "夏天；夏季", "examples": ["夏休み：暑假", "夏になる：到了夏天"]},
    "春": {"meaning": "春天；春季", "examples": ["春が来る：春天来了", "春風：春风"]},
    "秋": {"meaning": "秋天；秋季", "examples": ["秋になる：到了秋天", "秋の空：秋日的天空"]},
    "冬": {"meaning": "冬天；冬季", "examples": ["冬休み：寒假", "冬が来る：冬天来了"]},
    "追う": {"meaning": "追赶；追逐", "examples": ["夢を追う：追逐梦想", "後を追う：追在后面"]},
    "接ぐ": {"meaning": "连接；衔接；接上", "examples": ["言葉を接ぐ：接着说话", "次に接ぐ：接到下一项"]},
    "時間": {"meaning": "时间；钟点", "examples": ["時間がない：没有时间", "時間だから：因为到时间了"]},
    "行く": {"meaning": "去；前往；进展", "examples": ["家に行く：去家里", "行こう：一起去吧"]},
    "私": {"meaning": "我；我自己", "examples": ["私のこと：关于我", "私は：至于我"]},
    "また": {"meaning": "又；再次；还", "examples": ["また会う：再次见面", "またね：再见"]},
}

GRAMMAR_PHRASES = {
    ("だ", "から"): {
        "surface": "だから",
        "reading": "だから",
        "meaning": "所以；因此（表示原因、理由或顺接）",
        "examples": ["時間だから行く：因为到时间了，所以要走", "だから言った：所以我才说过"],
        "part_of_speech": "接续词・语法表达",
    },
}


def kata_to_hira(value: str) -> str:
    return "".join(chr(ord(char) - 0x60) if "ァ" <= char <= "ヶ" else char for char in value)


def has_kanji(value: str) -> bool:
    return any("\u3400" <= char <= "\u9fff" or char == "々" for char in value)


def is_kana(char: str) -> bool:
    return "ぁ" <= char <= "ゖ" or "ァ" <= char <= "ヶ" or char == "ー"


def split_ruby(surface: str, reading: str) -> tuple[str, str, str]:
    """Split a token into ruby base, ruby reading and okurigana suffix."""
    suffix_length = 0
    for index in range(1, min(len(surface), len(reading)) + 1):
        if surface[-index] == reading[-index] and is_kana(surface[-index]):
            suffix_length = index
        else:
            break
    base = surface[:-suffix_length] if suffix_length else surface
    suffix = surface[-suffix_length:] if suffix_length else ""
    ruby = reading[:-suffix_length] if suffix_length else reading
    return base, ruby, suffix


class LyricLine(BaseModel):
    id: int
    text: str = Field(min_length=1, max_length=500)


class AnnotationRequest(BaseModel):
    lines: list[LyricLine] = Field(max_length=300)


class AnnotationToken(BaseModel):
    index: int
    surface: str
    reading: str
    is_symbol: bool = False
    base: str
    ruby: str
    suffix: str
    part_of_speech: str
    dictionary_form: str
    normalized_form: str
    inflection_type: str
    inflection_form: str
    meaning: str | None = None
    examples: list[str] = Field(default_factory=list)
    needs_review: bool


class AnnotatedLine(BaseModel):
    id: int
    tokens: list[AnnotationToken]


class ReviewToken(BaseModel):
    index: int
    surface: str = Field(min_length=1, max_length=500)
    reading: str = Field(default="", max_length=100)
    is_symbol: bool = False
    segmentation_locked: bool = False
    dictionary_form: str = Field(default="", max_length=100)
    part_of_speech: str = Field(default="", max_length=100)


class ReviewLyricLine(LyricLine):
    tokens: list[ReviewToken] | None = Field(default=None, max_length=500)


class SongReviewRequest(BaseModel):
    song_id: str = Field(min_length=1, max_length=120)
    title: str = Field(min_length=1, max_length=160)
    artist: str = Field(default="", max_length=160)
    lines: list[ReviewLyricLine] = Field(min_length=1, max_length=300)


class TokenContext(BaseModel):
    surface: str = Field(default="", max_length=100)
    reading: str = Field(default="", max_length=100)
    dictionary_form: str = Field(default="", max_length=100)
    part_of_speech: str = Field(default="", max_length=100)


class ExplainSelectionRequest(BaseModel):
    selection: str = Field(min_length=1, max_length=100)
    line_text: str = Field(min_length=1, max_length=500)
    previous_line: str = Field(default="", max_length=500)
    next_line: str = Field(default="", max_length=500)
    learner_level: Literal["N5", "N4", "N3", "N2", "N1"] = "N3"
    token: TokenContext | None = None


class SentenceContextLine(BaseModel):
    id: int
    text: str = Field(min_length=1, max_length=500)
    translation: str = Field(default="", max_length=500)
    previous_line: str = Field(default="", max_length=500)
    next_line: str = Field(default="", max_length=500)


class ExplainSentenceBatchRequest(BaseModel):
    lines: list[SentenceContextLine] = Field(min_length=1, max_length=8)


class SplitLyricTranslationRequest(BaseModel):
    first: str = Field(min_length=1, max_length=500)
    second: str = Field(min_length=1, max_length=500)
    original_translation: str = Field(default="", max_length=1000)
    previous_line: str = Field(default="", max_length=500)
    next_line: str = Field(default="", max_length=500)


@lru_cache(maxsize=1)
def get_tokenizer():
    return dictionary.Dictionary().create()


TOKENIZER_LOCK = threading.Lock()


def annotate_text(text: str) -> list[AnnotationToken]:
    # Sudachi's shared Rust tokenizer cannot be borrowed by two worker threads.
    # Hold the lock while consuming morphemes as well as calling tokenize().
    with TOKENIZER_LOCK:
        return _annotate_text_locked(text)


def _annotate_text_locked(text: str) -> list[AnnotationToken]:
    sudachi = get_tokenizer()
    mode = tokenizer.Tokenizer.SplitMode.C
    result: list[AnnotationToken] = []

    for index, morpheme in enumerate(sudachi.tokenize(text, mode)):
        surface = morpheme.surface()
        raw_reading = morpheme.reading_form()
        reading = kata_to_hira(raw_reading) if raw_reading and raw_reading != "*" else ""
        dictionary_form = morpheme.dictionary_form() or surface
        if dictionary_form == "*":
            dictionary_form = surface
        normalized_form = morpheme.normalized_form() or dictionary_form
        if normalized_form == "*":
            normalized_form = dictionary_form
        pos_values = morpheme.part_of_speech()
        inflection_type = pos_values[4] if len(pos_values) > 4 and pos_values[4] != "*" else "无活用"
        inflection_form = pos_values[5] if len(pos_values) > 5 and pos_values[5] != "*" else "基本形"
        # Sudachi returns spaces and punctuation as morphemes.  In particular, a
        # plain space can have the reading "記号", which previously leaked into
        # the learner-facing reading line as "きごう".  Keep the character for
        # the original lyric, but never treat it as a word or give it a reading.
        is_symbol = not any(character.isalnum() for character in surface)
        if is_symbol:
            result.append(AnnotationToken(
                index=index, surface=surface, reading="", is_symbol=True,
                base=surface, ruby="", suffix="", part_of_speech="・".join(pos_values[:2]),
                dictionary_form=surface, normalized_form=surface,
                inflection_type=inflection_type, inflection_form=inflection_form,
                meaning=None, examples=[], needs_review=False,
            ))
            continue
        word_entry = WORD_LEXICON.get(dictionary_form) or WORD_LEXICON.get(normalized_form) or WORD_LEXICON.get(surface)
        if not word_entry:
            lookup_candidates = tuple(dict.fromkeys(
                value for value in (dictionary_form, normalized_form, surface) if value and value != "*"
            ))
            word_entry = lookup_tomoshi_word(lookup_candidates, reading, pos_values[0] if pos_values else "")
        contains_kanji = has_kanji(surface)
        base, ruby, suffix = split_ruby(surface, reading) if contains_kanji and reading else (surface, "", "")
        result.append(AnnotationToken(
            index=index, surface=surface, reading=reading or surface, base=base, ruby=ruby, suffix=suffix,
            part_of_speech="・".join(pos_values[:2]), dictionary_form=dictionary_form,
            normalized_form=normalized_form, inflection_type=inflection_type, inflection_form=inflection_form,
            meaning=word_entry["meaning"] if word_entry else None,
            examples=word_entry["examples"] if word_entry else [], needs_review=contains_kanji and not bool(reading),
        ))
    return merge_grammar_phrases(result)


def merge_grammar_phrases(tokens: list[AnnotationToken]) -> list[AnnotationToken]:
    """Merge high-frequency grammar expressions that a morphological parser splits apart."""
    merged: list[AnnotationToken] = []
    index = 0
    while index < len(tokens):
        matched = False
        for parts, definition in GRAMMAR_PHRASES.items():
            candidate = tokens[index:index + len(parts)]
            if tuple(token.surface for token in candidate) != parts:
                continue
            merged.append(AnnotationToken(
                index=len(merged), surface=definition["surface"], reading=definition["reading"],
                base=definition["surface"], ruby="", suffix="", part_of_speech=definition["part_of_speech"],
                dictionary_form=definition["surface"], normalized_form=definition["surface"],
                inflection_type="无活用", inflection_form="语法表达", meaning=definition["meaning"],
                examples=definition["examples"], needs_review=False,
            ))
            index += len(parts)
            matched = True
            break
        if not matched:
            merged.append(tokens[index].model_copy(update={"index": len(merged)}))
            index += 1
    return merged


AI_CACHE_TTL_SECONDS = 24 * 60 * 60
AI_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
AI_CACHE_LOCK = threading.Lock()
AI_REQUESTS: dict[str, deque[float]] = defaultdict(deque)
AI_RATE_LOCK = threading.Lock()


def get_ai_limit() -> int:
    try:
        return max(1, min(int(os.getenv("AI_REQUESTS_PER_MINUTE", "20")), 120))
    except ValueError:
        return 20


def ai_cache_key(action: str, payload: dict[str, Any], config: Provider | None = None) -> str:
    content = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(f"{(config or default_provider()).fingerprint}:{action}:{content}".encode("utf-8")).hexdigest()


def get_cached_ai_result(key: str) -> dict[str, Any] | None:
    now = time.monotonic()
    with AI_CACHE_LOCK:
        cached = AI_CACHE.get(key)
        if cached and now - cached[0] < AI_CACHE_TTL_SECONDS:
            return cached[1]
        AI_CACHE.pop(key, None)
    return None


def set_cached_ai_result(key: str, result: dict[str, Any]) -> None:
    with AI_CACHE_LOCK:
        AI_CACHE[key] = (time.monotonic(), result)


def enforce_ai_rate_limit(client_host: str) -> None:
    now = time.monotonic()
    with AI_RATE_LOCK:
        history = AI_REQUESTS[client_host]
        while history and now - history[0] >= 60:
            history.popleft()
        if len(history) >= get_ai_limit():
            raise HTTPException(status_code=429, detail="AI 请求过于频繁，请稍后再试。")
        history.append(now)


def call_deepseek_json(
    action: str, prompt: str, payload: dict[str, Any], *,
    client_host: str, max_tokens: int,
    thinking: Literal["enabled", "disabled"] = "disabled",
    config: Provider | None = None, use_cache: bool = True,
) -> dict[str, Any]:
    """Legacy function name retained; all providers share this request path."""
    provider = config or default_provider()
    if config is None and not provider.api_key:
        raise HTTPException(503, "尚未配置 AI 服务，请打开右上角「设置 → AI 服务」填写配置。")
    cache_key = ai_cache_key(action, payload, provider)
    cached = get_cached_ai_result(cache_key) if use_cache else None
    if cached is not None:
        return cached
    enforce_ai_rate_limit(client_host)
    try:
        result = request_json(provider, prompt, payload, max_tokens, thinking)
    except HTTPException as exc:
        if provider.protocol != "deepseek" or thinking != "enabled" or "JSON" not in str(exc.detail):
            raise
        result = request_json(provider, prompt, payload, max_tokens, "disabled")
    if use_cache:
        set_cached_ai_result(cache_key, result)
    return result


def client_host(request: Request) -> str:
    return request.client.host if request.client else "local"


def is_valid_reading(reading: str) -> bool:
    return bool(reading) and len(reading) <= 100 and all(is_kana(char) or char in "・' 　" for char in reading)


def text_field(value: Any, *, limit: int = 240) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def song_heading_key(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value)
    normalized = re.sub(r"\([^)]*\)|（[^）]*）|【[^】]*】|\[[^\]]*\]", "", normalized)
    normalized = re.sub(r"\s+", "", normalized).casefold()
    return re.sub(r"[‐‑‒–—－]", "-", normalized)


def is_song_heading_line(text: str, title: str, artist: str) -> bool:
    if re.match(r"^(?:歌名|歌曲名|曲名|歌曲|歌手|歌唱|演唱|アーティスト|artist|singer|vocal|title|song)\s*[:：]", text.strip(), re.I):
        return True
    heading = song_heading_key(text)
    title_key = song_heading_key(title)
    artist_key = song_heading_key(artist)
    if not title_key or not artist_key:
        return False
    return any(heading in (f"{title_key}{separator}{artist_key}", f"{artist_key}{separator}{title_key}")
               for separator in ("-", "·", "・", "/", "|", "｜"))


def artwork_search_key(value: str) -> str:
    """Make a forgiving comparison key for Japanese, Latin, and spaced metadata."""
    return "".join(character for character in value.casefold() if character.isalnum())


def artwork_title_candidates(title: str) -> list[str]:
    """Return likely catalog titles after removing common LRC release annotations."""
    original = re.sub(r"\s+", " ", title).strip()
    candidates = [original]
    for separator in ("≫", "»", "｜", "|", "／"):
        if separator in original:
            candidates.append(original.split(separator, 1)[0].strip())
    candidates.append(re.sub(r"\s*[（(\[【〈《].*$", "", original).strip())
    candidates.append(re.split(
        r"\s+(?:TV(?:\s*SIZE|\s*VER(?:SION)?|\s*EDIT)?|ANIME|アニメ|挿入歌|主題歌|OP|ED)\b",
        original,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0].strip())
    return list(dict.fromkeys(candidate for candidate in candidates if candidate))


def artwork_match_score(result: dict[str, Any], title: str, artist: str) -> int:
    """Prefer the result whose track and artist names best match the LRC metadata."""
    title_key = artwork_search_key(title)
    artist_key = artwork_search_key(artist)
    track_key = artwork_search_key(str(result.get("trackName", "")))
    result_artist_key = artwork_search_key(str(result.get("artistName", "")))
    score = 0
    if title_key and track_key:
        score += 8 if title_key == track_key else 3 if title_key in track_key or track_key in title_key else 0
    if artist_key and result_artist_key:
        score += 5 if artist_key == result_artist_key else 2 if artist_key in result_artist_key or result_artist_key in artist_key else 0
    return score


def fetch_itunes_songs(query: str) -> list[dict[str, Any]]:
    if not query:
        return []
    params = urllib_parse.urlencode({
        "term": query,
        "country": "JP",
        "media": "music",
        "entity": "song",
        "limit": "12",
    })
    http_request = urllib_request.Request(
        f"https://itunes.apple.com/search?{params}",
        headers={"Accept": "application/json", "User-Agent": "UTA-Japanese-Song-Learning/0.1"},
    )
    try:
        with urllib_request.urlopen(http_request, timeout=8) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (OSError, ValueError, urllib_error.URLError, urllib_error.HTTPError, UnicodeDecodeError):
        return []
    results = payload.get("results", []) if isinstance(payload, dict) else []
    return [item for item in results if isinstance(item, dict) and item.get("artworkUrl100")]


def find_song_artwork(title: str, artist: str = "") -> dict[str, str]:
    """Look up public store artwork without exposing this external API to the browser."""
    titles = artwork_title_candidates(title)
    if not titles:
        return {}
    search_title = min(titles, key=len)
    queries = [" ".join(part for part in (search_title, artist) if part).strip(), search_title]
    candidates: list[dict[str, Any]] = []
    for query in dict.fromkeys(queries):
        candidates.extend(fetch_itunes_songs(query))
        if candidates:
            best_score = max(max(artwork_match_score(item, candidate, artist) for candidate in titles) for item in candidates)
            if best_score >= 8:
                break
    if not candidates:
        return {}
    match = max(candidates, key=lambda item: max(artwork_match_score(item, candidate, artist) for candidate in titles))
    match_score = max(artwork_match_score(match, candidate, artist) for candidate in titles)
    if match_score < 3:
        return {}
    artwork_url = str(match.get("artworkUrl100", "")).replace("100x100bb", "600x600bb")
    source_url = str(match.get("trackViewUrl") or match.get("collectionViewUrl") or "")
    return {"artwork_url": artwork_url, "source_url": source_url, "provider": "Apple Music"}


app = FastAPI(title="UTA annotation API", version="0.3.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"], allow_methods=["*"], allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "tomoshi_dictionary": tomoshi_is_available()}


@app.get("/api/ai/status")
def ai_status() -> dict[str, Any]:
    provider = default_provider()
    return {"configured": bool(provider.api_key), "provider": provider.name, "model": provider.model}


@app.post("/api/ai/test")
def test_ai_connection(request: Request) -> dict[str, Any]:
    config = provider_from_request(request)
    result = call_deepseek_json(
        "connection-test", 'Return exactly {"ok":true}.', {},
        client_host=client_host(request), max_tokens=256, config=config, use_cache=False,
    )
    if result.get("ok") is not True:
        raise HTTPException(502, "服务已响应，但 JSON 测试未通过，请检查模型兼容性。")
    provider = config or default_provider()
    return {"ok": True, "provider": provider.name, "model": provider.model}


@app.get("/api/artwork/search")
def search_song_artwork(title: str, artist: str = "") -> dict[str, str]:
    """Return the closest Apple Music cover match, or an empty object on a safe miss."""
    safe_title = text_field(title, limit=160)
    safe_artist = text_field(artist, limit=160)
    if not safe_title:
        raise HTTPException(status_code=422, detail="歌曲名不能为空")
    return find_song_artwork(safe_title, safe_artist)


@app.get("/api/artwork/candidates")
def search_song_artwork_candidates(title: str, artist: str = "") -> dict[str, Any]:
    """在多个音乐目录检索候选封面，由用户核对并选择。"""
    safe_title = text_field(title, limit=160)
    safe_artist = text_field(artist, limit=160)
    if not safe_title:
        raise HTTPException(status_code=422, detail="歌曲名不能为空")
    return search_artwork_candidates(safe_title, safe_artist)


@app.get("/api/artwork/image")
def download_song_artwork_image(url: str) -> Response:
    """仅供网页端把已选音乐平台封面压缩保存；不持久缓存图片。"""
    try:
        content, media_type = fetch_artwork_image(url)
    except (ValueError, OSError, urllib_error.URLError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(content=content, media_type=media_type, headers={"Cache-Control": "no-store"})


@app.post("/api/annotate/batch", response_model=list[AnnotatedLine])
def annotate_batch(request: AnnotationRequest) -> list[AnnotatedLine]:
    return [AnnotatedLine(id=line.id, tokens=annotate_text(line.text)) for line in request.lines]


@app.post("/api/ai/review-song")
def review_song_with_ai(payload: SongReviewRequest, request: Request) -> dict[str, Any]:
    """Review the displayed tokens; AI proposals never modify lyrics themselves."""
    lyric_lines = [line for line in payload.lines if not is_song_heading_line(line.text, payload.title, payload.artist)]
    reviewed_lines: list[tuple[ReviewLyricLine, list[ReviewToken | AnnotationToken]]] = []
    for line in lyric_lines:
        if line.tokens is not None:
            if ("".join(token.surface for token in line.tokens) != line.text
                    or len({token.index for token in line.tokens}) != len(line.tokens)):
                raise HTTPException(status_code=422, detail="复核词组与当前歌词不一致，请重新注音后重试。")
            tokens = line.tokens
        else:
            tokens = annotate_text(line.text)
        reviewed_lines.append((line, tokens))
    lookup = {(line.id, token.index): token for line, tokens in reviewed_lines for token in tokens
              if token.reading and token.surface.strip() and not token.is_symbol}
    review_lines = [
        {"id": source_line.id, "text": source_line.text, "tokens": [
            {"index": token.index, "surface": token.surface, "reading": token.reading,
             "dictionary_form": token.dictionary_form, "part_of_speech": token.part_of_speech,
             "segmentation_locked": token.segmentation_locked if isinstance(token, ReviewToken) else False}
            for token in tokens if token.reading and token.surface.strip() and not token.is_symbol
        ]}
        for source_line, tokens in reviewed_lines
    ]
    if not lookup:
        return {"suggestions": [], "segmentation_suggestions": [], "reviewed_token_count": 0,
                "notice": "没有可复核的歌词读音；歌名和歌手资料行已跳过。"}
    ai_input = {"lines": review_lines}
    prompt = (
        "Review Japanese song lyric readings AND dictionary word boundaries using the supplied CURRENT tokens and neighboring lyric context. "
        "Flag only likely wrong or context-dependent readings, and word boundaries that would substantially mislead a learner. "
        "Never propose a segmentation change across punctuation/whitespace or for tokens marked segmentation_locked=true (user choice). "
        "Do not invent stylistic changes or repeat correct tokens. Return JSON: "
        '{"suggestions":[{"line_id":number,"token_index":number,"suggested_reading":"hiragana","confidence":number,"reason":"concise Chinese reason"}],'
        '"segmentation_suggestions":[{"line_id":number,"start_token_index":number,"end_token_index":number,'
        '"suggested_segments":["word", "word"],"confidence":number,"reason":"concise Chinese reason"}]}. '
        "For segmentation use an inclusive contiguous range of existing token indices; suggested_segments must concatenate EXACTLY to that range's original surface text. "
        "Use confidence 0..1 and only >=0.55; at most 20 reading and 12 segmentation suggestions."
    )
    result = call_deepseek_json(
        "review-song", prompt, ai_input, client_host=client_host(request), config=provider_from_request(request),
        max_tokens=4200, thinking="disabled",
    )
    suggestions: list[dict[str, Any]] = []
    seen: set[tuple[int, int]] = set()
    raw_suggestions = result.get("suggestions", [])
    for raw in raw_suggestions if isinstance(raw_suggestions, list) else []:
        if not isinstance(raw, dict):
            continue
        line_id, token_index = raw.get("line_id"), raw.get("token_index")
        if not isinstance(line_id, int) or not isinstance(token_index, int) or (line_id, token_index) in seen:
            continue
        original = lookup.get((line_id, token_index))
        suggested = text_field(raw.get("suggested_reading"), limit=100)
        if not original or not is_valid_reading(suggested) or suggested == original.reading:
            continue
        try:
            confidence = max(0.0, min(float(raw.get("confidence", 0)), 1.0))
        except (TypeError, ValueError):
            continue
        if confidence < 0.55:
            continue
        suggestions.append({"line_id": line_id, "token_index": token_index, "surface": original.surface,
                            "original_reading": original.reading, "suggested_reading": suggested,
                            "confidence": round(confidence, 2),
                            "reason": text_field(raw.get("reason"), limit=220) or "建议结合原唱再确认。"})
        seen.add((line_id, token_index))
        if len(suggestions) == 20:
            break
    segmentation_suggestions: list[dict[str, Any]] = []
    seen_ranges: set[tuple[int, int, int]] = set()
    token_lines = {line.id: tokens for line, tokens in reviewed_lines}
    raw_segments = result.get("segmentation_suggestions", [])
    for raw in raw_segments if isinstance(raw_segments, list) else []:
        if not isinstance(raw, dict):
            continue
        line_id = raw.get("line_id")
        first_index, last_index = raw.get("start_token_index"), raw.get("end_token_index")
        if (not isinstance(line_id, int) or not isinstance(first_index, int) or not isinstance(last_index, int)
                or (line_id, first_index, last_index) in seen_ranges):
            continue
        tokens = token_lines.get(line_id, [])
        first = next((i for i, token in enumerate(tokens) if token.index == first_index), -1)
        last = next((i for i, token in enumerate(tokens) if token.index == last_index), -1)
        if first < 0 or last < first or last - first > 7:
            continue
        group = tokens[first:last + 1]
        if any(token.is_symbol or getattr(token, "segmentation_locked", False) for token in group):
            continue
        original = [token.surface for token in group]
        proposed = raw.get("suggested_segments")
        if (not isinstance(proposed, list) or not 1 <= len(proposed) <= 8
                or any(not isinstance(piece, str) or not piece or len(piece) > 50
                       or any(not (char.isalnum() or char in "々ー") for char in piece) for piece in proposed)
                or "".join(proposed) != "".join(original) or proposed == original):
            continue
        try:
            confidence = max(0.0, min(float(raw.get("confidence", 0)), 1.0))
        except (TypeError, ValueError):
            continue
        if confidence < 0.55:
            continue
        segmentation_suggestions.append({"line_id": line_id, "start_token_index": first_index,
                                         "end_token_index": last_index, "original_segments": original,
                                         "suggested_segments": proposed, "confidence": round(confidence, 2),
                                         "reason": text_field(raw.get("reason"), limit=220) or "建议结合语义与原唱确认词界。"})
        seen_ranges.add((line_id, first_index, last_index))
        if len(segmentation_suggestions) == 12:
            break
    return {"suggestions": suggestions, "segmentation_suggestions": segmentation_suggestions,
            "reviewed_token_count": len(lookup),
            "notice": "AI 只提供读音与分词建议；请检查后再应用。"}


@app.post("/api/ai/explain-sentences")
def explain_sentences_with_ai(payload: ExplainSentenceBatchRequest, request: Request) -> dict[str, Any]:
    """Prepare concise whole-line explanations for a user-confirmed song import."""
    line_lookup = {line.id: line for line in payload.lines}
    if len(line_lookup) != len(payload.lines):
        raise HTTPException(status_code=422, detail="歌词句子编号不能重复。")
    ai_input = {"lines": [line.model_dump() for line in payload.lines]}
    prompt = (
        "Explain EACH Japanese lyric line to a Chinese-speaking learner with some Japanese foundation. "
        "Use adjacent lines and any supplied Chinese translation only as context; correct the translation if needed. "
        "Focus on the meaning of the WHOLE sentence, notable vocabulary and grammar, and a useful pronunciation "
        "or singing note only when there is one. Do not invent readings or song facts. Keep every field concise. "
        "Return exactly one JSON object with this schema: "
        '{"explanations":[{"line_id":number,"meaning":"Chinese whole-line meaning",'
        '"grammar":["brief Chinese point"],"vocabulary":[{"surface":"Japanese expression",'
        '"meaning":"Chinese contextual meaning"}],"pronunciation_tip":"brief Chinese note or empty string"}]}. '
        "Include one entry for every input line_id; at most 3 grammar points and 4 vocabulary items per line."
    )
    result = call_deepseek_json(
        "explain-sentences-v1", prompt, ai_input, client_host=client_host(request), config=provider_from_request(request),
        max_tokens=3400, thinking="disabled",
    )
    raw_items = result.get("explanations", [])
    explanations: list[dict[str, Any]] = []
    seen: set[int] = set()
    for raw in raw_items if isinstance(raw_items, list) else []:
        if not isinstance(raw, dict) or type(raw.get("line_id")) is not int:
            continue
        line_id = raw["line_id"]
        if line_id not in line_lookup or line_id in seen:
            continue
        meaning = text_field(raw.get("meaning"), limit=320)
        if not meaning:
            continue
        raw_grammar = raw.get("grammar", [])
        raw_vocabulary = raw.get("vocabulary", [])
        grammar = [text_field(item, limit=180) for item in raw_grammar if text_field(item, limit=180)][:3] if isinstance(raw_grammar, list) else []
        vocabulary: list[dict[str, str]] = []
        if isinstance(raw_vocabulary, list):
            for item in raw_vocabulary:
                if not isinstance(item, dict):
                    continue
                surface = text_field(item.get("surface"), limit=80)
                word_meaning = text_field(item.get("meaning"), limit=160)
                if surface and word_meaning:
                    vocabulary.append({"surface": surface, "meaning": word_meaning})
                if len(vocabulary) == 4:
                    break
        explanations.append({
            "line_id": line_id,
            "meaning": meaning,
            "grammar": grammar,
            "vocabulary": vocabulary,
            "pronunciation_tip": text_field(raw.get("pronunciation_tip"), limit=240),
        })
        seen.add(line_id)
    if not explanations:
        with AI_CACHE_LOCK:
            AI_CACHE.pop(ai_cache_key("explain-sentences-v1", ai_input, provider_from_request(request)), None)
        raise HTTPException(status_code=502, detail="AI 未返回可用的整句解析，请稍后重试。")
    return {"explanations": explanations, "requested_count": len(payload.lines)}


@app.post("/api/ai/translate-split-lyric")
def translate_split_lyric(payload: SplitLyricTranslationRequest, request: Request) -> dict[str, str]:
    ai_input = payload.model_dump()
    config = provider_from_request(request)
    action = "translate-split-lyric-v1"
    result = call_deepseek_json(
        action,
        "Translate the two consecutive parts of one song lyric into concise Simplified Chinese. "
        "Use neighboring lyrics and the old translation only as context. Translate first and second "
        "separately, preserving the meaning of the whole expression without repeating the whole "
        "translation in both parts. Keep incomplete phrases incomplete when appropriate. "
        'Return only JSON with string fields "first" and "second", in their given order.',
        ai_input, client_host=client_host(request), config=config, max_tokens=650, thinking="disabled",
    )
    first = text_field(result.get("first"), limit=500)
    second = text_field(result.get("second"), limit=500)
    if not first or not second:
        with AI_CACHE_LOCK:
            AI_CACHE.pop(ai_cache_key(action, ai_input, config), None)
        raise HTTPException(status_code=502, detail="AI 未返回两句可用译文，请重试或手动填写。")
    return {"first": first, "second": second}


@app.post("/api/ai/explain-selection")
def explain_selection_with_ai(payload: ExplainSelectionRequest, request: Request) -> dict[str, Any]:
    """Explain a user-selected span using only its immediate lyric context."""
    local_tokens = annotate_text(payload.selection)
    local_analysis = [
        {"surface": token.surface, "reading": token.reading, "dictionary_form": token.dictionary_form,
         "part_of_speech": token.part_of_speech, "inflection_type": token.inflection_type,
         "inflection_form": token.inflection_form, "local_meaning": token.meaning}
        for token in local_tokens
    ]
    ai_input = {"selection": payload.selection.strip(), "line_text": payload.line_text,
                "previous_line": payload.previous_line, "next_line": payload.next_line,
                "learner_level": payload.learner_level, "local_dictionary_analysis": local_analysis,
                "selected_token": payload.token.model_dump() if payload.token else None}
    prompt = (
        "Explain the selected Japanese lyric span to a Chinese-speaking learner at the requested JLPT level. "
        "Use the local analysis as a hint, but correct it if context clearly requires. Be concise, distinguish "
        "the common dictionary meaning from the lyric-context meaning, and state uncertainty instead of guessing. "
        "If the selection is a single Japanese word with genuinely common alternative readings, list at most three "
        "alternatives and explain the meaning or context that distinguishes each one. Do not invent readings, do not "
        "repeat the contextual reading, and return an empty list for a multiword span or when there is no useful alternative. "
        "Return exactly this JSON object: {\"term\":string,\"reading\":string,\"common_meaning\":string,"
        "\"contextual_meaning\":string,\"part_of_speech\":string,\"dictionary_form\":string,"
        "\"conjugation\":string,\"alternative_readings\":[{\"reading\":string,\"meaning\":string,\"when_to_use\":string}],"
        "\"usages\":[string],\"learning_tip\":string,\"caution\":string}."
    )
    result = call_deepseek_json(
        "explain-selection", prompt, ai_input, client_host=client_host(request), config=provider_from_request(request),
        max_tokens=4000, thinking="enabled",
    )
    usages = result.get("usages", [])
    if not isinstance(usages, list):
        usages = []
    contextual_reading = text_field(result.get("reading"), limit=120) or "・".join(token.reading for token in local_tokens)
    alternatives: list[dict[str, str]] = []
    raw_alternatives = result.get("alternative_readings", [])
    if isinstance(raw_alternatives, list):
        for item in raw_alternatives:
            if not isinstance(item, dict):
                continue
            reading = text_field(item.get("reading"), limit=100)
            if not is_valid_reading(reading) or reading == contextual_reading or any(existing["reading"] == reading for existing in alternatives):
                continue
            alternatives.append({
                "reading": reading,
                "meaning": text_field(item.get("meaning"), limit=160),
                "when_to_use": text_field(item.get("when_to_use"), limit=220),
            })
            if len(alternatives) == 3:
                break
    return {
        "term": text_field(result.get("term"), limit=120) or payload.selection.strip(),
        "reading": contextual_reading,
        "common_meaning": text_field(result.get("common_meaning"), limit=300),
        "contextual_meaning": text_field(result.get("contextual_meaning"), limit=360),
        "part_of_speech": text_field(result.get("part_of_speech"), limit=120),
        "dictionary_form": text_field(result.get("dictionary_form"), limit=120),
        "conjugation": text_field(result.get("conjugation"), limit=180),
        "alternative_readings": alternatives,
        "usages": [text_field(item, limit=220) for item in usages if text_field(item, limit=220)][:5],
        "learning_tip": text_field(result.get("learning_tip"), limit=300),
        "caution": text_field(result.get("caution"), limit=240),
        "notice": "AI 讲解基于所选内容和相邻歌词，仅作学习参考。",
    }
