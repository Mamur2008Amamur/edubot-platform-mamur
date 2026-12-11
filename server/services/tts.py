"""
High-Speed Neural TTS Engine (Uzbek MadinaNeural / SardorNeural + German Katja/Conrad).
Features:
- Automatic Uzbek text/math/number/phoneme normalization via uzbek_tts_norm
- Parallel synthesis for long text; short and medium Uzbek passages retain one speech contour
- Two-tier cache (in-memory LRU + persistent disk cache across server restarts)
- Persistent JSON-line worker mode (--worker) + backward-compatible one-shot mode
"""

import sys
import os
import re
import json
import base64
import hashlib
import asyncio
import threading
from collections import OrderedDict
import edge_tts

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _THIS_DIR)
from uzbek_tts_norm import normalize_uzbek_for_tts, clean_generic_tts

_CACHE_DIR = (
    os.path.join("/tmp", "edubot_tts_cache")
    if os.environ.get("VERCEL")
    else os.path.join(_THIS_DIR, ".tts_cache")
)
_MEM_CACHE_MAX = 250
_DISK_CACHE_MAX = 400
_UZ_SINGLE_PASS_MAX_CHARS = 1600
_mem_cache: OrderedDict[str, bytes] = OrderedDict()

_GERMAN_SPEECH_TERMS = (
    "der einfache Satz", "Reflexive Verben", "Das Alphabet", "Buchstabe", "Buchstaben",
    "Umlaut", "Umlaute", "Eszett", "Nominativ", "Akkusativ", "Dativ", "Genitiv",
    "Präteritum", "Plusquamperfekt", "Perfekt", "Futur", "Passiv", "Konjunktiv",
    "Infinitiv", "Partizip", "Nebensatz", "Hauptsatz", "Subjekt", "Prädikat",
    "Modalverb", "Modalverben", "Nullartikel", "Indefinitpronomen", "Nominalisierung",
    "Doppelkonnektoren", "Präposition", "Präpositionen", "Artikel",
    "Deutsch",
)
_GERMAN_TERMS_RE = re.compile(
    r"(?<!\w)(?:" + "|".join(re.escape(term) for term in sorted(_GERMAN_SPEECH_TERMS, key=len, reverse=True)) + r")(?!\w)",
    re.IGNORECASE,
)
_GERMAN_UMLAUT_RE = re.compile(r"(?<!\w)[A-Za-zÄÖÜäöüß-]*[ÄÖÜäöüß][A-Za-zÄÖÜäöüß-]*(?!\w)")
_GERMAN_ARTICLE_PHRASE_RE = re.compile(
    r"(?<!\w)(?i:der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|kein|keine|"
    r"keinen|keinem|mein|meine|dein|deine|sein|seine|ihr|ihre|unser|unsere)\s+"
    r"(?:(?:[a-zäöüß][\wäöüß-]*)\s+){0,2}[A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]*(?!\w)"
)
_GERMAN_EXPLICIT_RE = re.compile(r"(\[\[DE\]\].*?\[\[/DE\]\])", re.IGNORECASE | re.DOTALL)
_GERMAN_QUOTED_RE = re.compile(r"(?:«([^»]+)»|„([^“]+)“|\"([^\"]+)\")")


def _looks_like_german_phrase(text: str) -> bool:
    phrase = text.strip()
    if not phrase:
        return False
    if _GERMAN_UMLAUT_RE.search(phrase) or _GERMAN_ARTICLE_PHRASE_RE.search(phrase):
        return True
    first = re.match(r"(?i)^(?:der|die|das|den|dem|des|ein|eine|ich|du|er|sie|es|wir|ihr|"
                     r"mich|dich|sich|nominativ|akkusativ|dativ|genitiv|perfekt|passiv|"
                     r"konjunktiv|infinitiv|partizip)\b", phrase)
    return bool(first or len(_GERMAN_TERMS_RE.findall(phrase)) >= 2)


def _wrap_unmarked_german_matches(text: str, pattern: re.Pattern[str]) -> str:
    parts = _GERMAN_EXPLICIT_RE.split(text)
    for index in range(0, len(parts), 2):
        parts[index] = pattern.sub(r"[[DE]]\g<0>[[/DE]]", parts[index])
    return "".join(parts)


def tag_german_inline_speech(text: str) -> str:
    """Mark recognizable German words and phrases for native-voice synthesis."""
    parts = _GERMAN_EXPLICIT_RE.split(text or "")
    for index in range(0, len(parts), 2):
        plain = parts[index]

        def tag_quoted(match: re.Match[str]) -> str:
            phrase = next((group for group in match.groups() if group is not None), "")
            return f"[[DE]]{phrase}[[/DE]]" if _looks_like_german_phrase(phrase) else match.group(0)

        plain = _GERMAN_QUOTED_RE.sub(tag_quoted, plain)
        plain = _wrap_unmarked_german_matches(plain, _GERMAN_ARTICLE_PHRASE_RE)
        plain = _wrap_unmarked_german_matches(plain, _GERMAN_UMLAUT_RE)
        plain = _wrap_unmarked_german_matches(plain, _GERMAN_TERMS_RE)
        parts[index] = plain

    tagged = "".join(parts)
    merge_pattern = re.compile(r"\[\[/DE\]\]([,;:\s]+)\[\[DE\]\]", re.IGNORECASE)
    number_pattern = re.compile(r"\[\[/DE\]\](\s+)([-+]?\d+(?:[.,]\d+)?)(\s+)\[\[DE\]\]", re.IGNORECASE)
    previous = None
    while previous != tagged:
        previous = tagged
        tagged = number_pattern.sub(r"\1\2\3", tagged)
        tagged = merge_pattern.sub(r"\1", tagged)
    return tagged


def prepare_tts_text(text: str, voice: str) -> str:
    raw = (text or "").strip()
    if not raw:
        return ""
    if (voice or "").lower().startswith("uz-"):
        return normalize_uzbek_for_tts(raw)
    return clean_generic_tts(raw)


def _cache_key(spoken_text: str, voice: str, rate: str, pitch: str) -> str:
    payload = f"{voice}|{rate}|{pitch}|{spoken_text}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:32]


def _get_cached_audio(key: str) -> bytes | None:
    if key in _mem_cache:
        _mem_cache.move_to_end(key)
        return _mem_cache[key]

    fpath = os.path.join(_CACHE_DIR, f"{key}.mp3")
    if os.path.isfile(fpath):
        try:
            with open(fpath, "rb") as f:
                data = f.read()
            if data:
                _put_mem_cache(key, data)
                return data
        except OSError:
            pass
    return None


def _put_mem_cache(key: str, data: bytes) -> None:
    _mem_cache[key] = data
    _mem_cache.move_to_end(key)
    while len(_mem_cache) > _MEM_CACHE_MAX:
        _mem_cache.popitem(last=False)


def _save_cached_audio(key: str, data: bytes) -> None:
    if not data:
        return
    _put_mem_cache(key, data)
    try:
        os.makedirs(_CACHE_DIR, exist_ok=True)
        fpath = os.path.join(_CACHE_DIR, f"{key}.mp3")
        tmp_path = f"{fpath}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp_path, "wb") as f:
            f.write(data)
        os.replace(tmp_path, fpath)

        # Prune oldest disk files if cache exceeds max entries
        files = [
            os.path.join(_CACHE_DIR, name)
            for name in os.listdir(_CACHE_DIR)
            if name.endswith(".mp3")
        ]
        if len(files) > _DISK_CACHE_MAX:
            files.sort(key=lambda p: os.path.getmtime(p))
            for old_f in files[: len(files) - _DISK_CACHE_MAX]:
                try:
                    os.remove(old_f)
                except OSError:
                    pass
    except OSError:
        pass


def split_sentences_for_parallel(text: str, max_chunks: int = 5) -> list[str]:
    """
    Split text into balanced sentence chunks for parallel Edge TTS synthesis.
    Short texts stay as 1 chunk; multi-sentence explanations synthesize concurrently.
    """
    clean = text.strip()
    if len(clean) < 130:
        return [clean]

    raw_sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", clean) if s.strip()]
    if len(raw_sents) <= 1:
        return [clean]

    # Merge very short fragments so each chunk has natural phrasing
    merged: list[str] = []
    buf = ""
    for sent in raw_sents:
        if not buf:
            buf = sent
        elif len(buf) < 55:
            buf = f"{buf} {sent}"
        else:
            merged.append(buf)
            buf = sent
    if buf:
        if merged and len(buf) < 35:
            merged[-1] = f"{merged[-1]} {buf}"
        else:
            merged.append(buf)

    # Cap total parallel chunks by combining adjacent pairs if needed
    while len(merged) > max_chunks:
        # Merge shortest adjacent pair
        best_idx = min(
            range(len(merged) - 1),
            key=lambda i: len(merged[i]) + len(merged[i + 1]),
        )
        merged[best_idx : best_idx + 2] = [f"{merged[best_idx]} {merged[best_idx + 1]}"]

    return merged


def _speech_chunks(text: str, voice: str, max_chunks: int = 5) -> list[str]:
    if (
        (voice or "").lower().startswith("uz-")
        and len(text) <= _UZ_SINGLE_PASS_MAX_CHARS
    ):
        return [text]
    return split_sentences_for_parallel(text, max_chunks=max_chunks)


async def _synth_single_chunk(
    chunk_text: str,
    voice: str,
    rate: str,
    pitch: str,
) -> bytes:
    last_error = None
    for attempt in range(3):
        try:
            audio_chunks = []
            communicate = edge_tts.Communicate(
                chunk_text,
                voice,
                rate=rate,
                pitch=pitch,
                connect_timeout=8,
                receive_timeout=20,
            )
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_chunks.append(chunk["data"])
            if audio_chunks:
                return b"".join(audio_chunks)
            raise RuntimeError("No audio chunks returned")
        except Exception as exc:
            last_error = exc
            if attempt < 2:
                await asyncio.sleep(0.35 * (attempt + 1))
            else:
                raise last_error
    return b""


def _resolve_rate(voice: str, rate: str | None) -> str:
    """Use a crisp, well-paced +8% rhythm for Uzbek and -4% articulated German."""
    if rate is not None and str(rate).strip():
        return str(rate).strip()
    low = (voice or "").lower()
    if low.startswith("uz-"):
        return "+8%"
    if low.startswith("de-"):
        return "-4%"
    return "+0%"


def _german_counterpart_voice(uz_voice: str) -> str:
    """Match Uzbek teacher gender to authentic native German Edge voice."""
    if "sardor" in (uz_voice or "").lower():
        return "de-DE-ConradNeural"
    return "de-DE-KatjaNeural"


def _strip_id3v2(mp3_data: bytes) -> bytes:
    """Strip ID3v2 tag header when concatenating MP3 frames cleanly."""
    if len(mp3_data) >= 10 and mp3_data[:3] == b"ID3":
        flags = mp3_data[5]
        size = (
            ((mp3_data[6] & 0x7F) << 21)
            | ((mp3_data[7] & 0x7F) << 14)
            | ((mp3_data[8] & 0x7F) << 7)
            | (mp3_data[9] & 0x7F)
        )
        offset = 10 + size + (10 if (flags & 0x10) else 0)
        return mp3_data[offset:] if offset < len(mp3_data) else mp3_data
    return mp3_data


def _join_mp3_parts(parts: list[bytes]) -> bytes:
    non_empty = [p for p in parts if p]
    if not non_empty:
        return b""
    out = [non_empty[0]]
    for part in non_empty[1:]:
        out.append(_strip_id3v2(part))
    return b"".join(out)


def _build_bilingual_jobs(text: str, base_voice: str, raw_rate: str | None):
    """Split text with [[DE]]...[[/DE]] tags into ordered (voice, rate, spoken_text) chunks."""
    uz_voice = base_voice or "uz-UZ-MadinaNeural"
    de_voice = _german_counterpart_voice(uz_voice)
    uz_rate = _resolve_rate(uz_voice, raw_rate)
    de_rate = "-4%" if (not raw_rate or str(raw_rate).strip() in ("+8%", "+10%", "+0%")) else _resolve_rate(de_voice, raw_rate)

    jobs: list[tuple[str, str, str]] = []

    def add_speech_jobs(job_voice: str, job_rate: str, spoken_text: str) -> None:
        for chunk in _speech_chunks(spoken_text, job_voice, max_chunks=4):
            if any(char.isalnum() for char in chunk):
                jobs.append((job_voice, job_rate, chunk))
            elif jobs:
                prev_voice, prev_rate, prev_text = jobs[-1]
                jobs[-1] = (prev_voice, prev_rate, prev_text + chunk)

    parts = re.split(r"(\[\[DE\]\].*?\[\[/DE\]\])", text, flags=re.S | re.I)
    for part in parts:
        if not part:
            continue
        m = re.match(r"^\[\[DE\]\](.*?)\[\[/DE\]\]$", part, flags=re.S | re.I)
        if m:
            de_clean = clean_generic_tts(m.group(1))
            if de_clean:
                add_speech_jobs(de_voice, de_rate, de_clean)
        else:
            uz_clean = prepare_tts_text(part, uz_voice)
            if uz_clean:
                add_speech_jobs(uz_voice, uz_rate, uz_clean)
    return jobs


def _pcm16_to_wav(pcm_bytes: bytes, sample_rate: int = 24000, channels: int = 1) -> bytes:
    import struct
    data_size = len(pcm_bytes)
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        sample_rate * channels * 2,
        channels * 2,
        16,
        b"data",
        data_size,
    )
    return header + pcm_bytes


def _synth_with_gemini_sync(text: str, voice: str) -> bytes:
    """Fallback neural audio via Gemini TTS API when Edge TTS is blocked or offline."""
    import urllib.request
    gem_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if not gem_key:
        raise RuntimeError("GEMINI_API_KEY not configured")
    clean = re.sub(r"\[\[/?(?:DE|EN|TARGET)\]\]", " ", text or "", flags=re.I)
    clean = clean_generic_tts(clean)
    if not clean:
        return b""
    male = "sardor" in (voice or "").lower() or "conrad" in (voice or "").lower()
    gem_voice = "Charon" if male else "Zephyr"
    payload = json.dumps({
        "contents": [{"parts": [{"text": clean}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": gem_voice}}},
        },
    }).encode("utf-8")
    last_err = None
    for model in ("gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview"):
        try:
            req = urllib.request.Request(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gem_key}",
                data=payload,
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            inline = data["candidates"][0]["content"]["parts"][0].get("inlineData", {})
            b64 = inline.get("data", "")
            mime = (inline.get("mimeType") or "").lower()
            raw_bytes = base64.b64decode(b64) if b64 else b""
            if not raw_bytes:
                raise RuntimeError("Empty Gemini audio payload")
            if raw_bytes[:4] == b"RIFF" or "wav" in mime:
                return raw_bytes
            return _pcm16_to_wav(raw_bytes, 24000, 1)
        except Exception as exc:
            last_err = exc
    raise last_err or RuntimeError("Gemini TTS failed")


async def synthesize_bytes(
    text: str,
    voice: str = "uz-UZ-MadinaNeural",
    rate: str | None = None,
    pitch: str = "+0Hz",
) -> bytes:
    raw = (text or "").strip()
    if not raw:
        return b""

    if (voice or "").lower().startswith("uz-"):
        raw = tag_german_inline_speech(raw)

    if re.search(r"\[\[DE\]\].*?\[\[/DE\]\]", raw, flags=re.S | re.I):
        eff_rate = _resolve_rate(voice, rate)
        key = _cache_key(f"bi|{raw}", voice, eff_rate, pitch)
        cached = _get_cached_audio(key)
        if cached is not None:
            return cached

        jobs = _build_bilingual_jobs(raw, voice, rate)
        if not jobs:
            return b""
        try:
            part_bytes = await asyncio.gather(
                *(_synth_single_chunk(t, v, r, pitch) for v, r, t in jobs)
            )
            audio = _join_mp3_parts(list(part_bytes))
        except Exception:
            audio = await asyncio.to_thread(_synth_with_gemini_sync, raw, voice)
        if audio:
            _save_cached_audio(key, audio)
        return audio

    spoken_text = prepare_tts_text(raw, voice)
    if not spoken_text:
        return b""

    eff_rate = _resolve_rate(voice, rate)
    key = _cache_key(spoken_text, voice, eff_rate, pitch)
    cached = _get_cached_audio(key)
    if cached is not None:
        return cached

    try:
        chunks = _speech_chunks(spoken_text, voice)
        if len(chunks) == 1:
            audio = await _synth_single_chunk(chunks[0], voice, eff_rate, pitch)
        else:
            part_bytes = await asyncio.gather(
                *(_synth_single_chunk(c, voice, eff_rate, pitch) for c in chunks)
            )
            audio = _join_mp3_parts(list(part_bytes))
    except Exception:
        audio = await asyncio.to_thread(_synth_with_gemini_sync, raw, voice)

    if audio:
        _save_cached_audio(key, audio)
    return audio


async def run_worker():
    """Persistent stdin/stdout JSON-line worker with parallel event-loop dispatch."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[str | None] = asyncio.Queue()

    def stdin_reader():
        try:
            for line in sys.stdin:
                loop.call_soon_threadsafe(queue.put_nowait, line)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    t = threading.Thread(target=stdin_reader, daemon=True)
    t.start()

    write_lock = asyncio.Lock()

    async def handle_line(raw_line: str):
        req_id = None
        try:
            req = json.loads(raw_line)
            req_id = req.get("id")
            text = req.get("text", "")
            voice = req.get("voice", "uz-UZ-MadinaNeural")
            rate = req.get("rate")
            pitch = req.get("pitch", "+0Hz")
            audio = await synthesize_bytes(text, voice, rate, pitch)
            resp = {
                "id": req_id,
                "ok": True,
                "audio_b64": base64.b64encode(audio).decode("ascii"),
            }
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}

        async with write_lock:
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()

    tasks = set()
    while True:
        line = await queue.get()
        if line is None:
            break
        line = line.strip()
        if not line:
            continue
        task = asyncio.create_task(handle_line(line))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


async def run_oneshot():
    try:
        input_data = sys.stdin.read()
        if not input_data.strip():
            sys.exit(0)
        params = json.loads(input_data)
        text = params.get("text", "").strip()
        voice = params.get("voice", "uz-UZ-MadinaNeural")
        rate = params.get("rate")
        pitch = params.get("pitch", "+0Hz")
        if not text:
            sys.exit(0)
        audio = await synthesize_bytes(text, voice, rate, pitch)
        if audio:
            sys.stdout.buffer.write(audio)
            sys.stdout.buffer.flush()
    except Exception as exc:
        sys.stderr.write(str(exc))
        sys.exit(1)


if __name__ == "__main__":
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    if "--worker" in sys.argv:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        asyncio.run(run_worker())
    else:
        asyncio.run(run_oneshot())
