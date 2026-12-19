from __future__ import annotations

import asyncio
import io
import logging
import os
from contextlib import asynccontextmanager
from typing import Any

import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps, UnidentifiedImageError
from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration

logging.basicConfig(level=os.getenv("OCR_LOG_LEVEL", "INFO"))
log = logging.getLogger("pdf-study-lab-ocr")

MODEL_ID = os.getenv(
    "OCR_MODEL_ID",
    "sherif1313/Arabic-English-handwritten-OCR-v3",
)
MODEL_REVISION = os.getenv("OCR_MODEL_REVISION", "a404b5b")
MAX_UPLOAD_BYTES = int(os.getenv("OCR_MAX_UPLOAD_MB", "20")) * 1024 * 1024
MAX_IMAGE_SIDE = int(os.getenv("OCR_MAX_IMAGE_SIDE", "2200"))

model: Qwen2_5_VLForConditionalGeneration | None = None
processor: Any | None = None
device_name = "unloaded"
load_error: str | None = None
model_loading = False
inference_lock = asyncio.Lock()


def choose_dtype() -> torch.dtype:
    if not torch.cuda.is_available():
        return torch.float32
    try:
        return torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    except Exception:
        return torch.float16


def load_model() -> None:
    global model, processor, device_name, load_error, model_loading
    if model is not None:
        return
    model_loading = True
    load_error = None
    log.info("Loading local HTR model: %s", MODEL_ID)
    try:
        dtype = choose_dtype()
        processor = AutoProcessor.from_pretrained(MODEL_ID, revision=MODEL_REVISION, trust_remote_code=True)
        model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
            MODEL_ID,
            torch_dtype=dtype,
            revision=MODEL_REVISION,
            device_map="auto",
            low_cpu_mem_usage=True,
            trust_remote_code=True,
        )
        model.eval()
        device_name = "cuda" if torch.cuda.is_available() else "cpu"
        load_error = None
        model_loading = False
        log.info("HTR model loaded on %s with dtype %s", device_name, dtype)
    except Exception as exc:
        processor = None
        model = None
        load_error = str(exc)
        model_loading = False
        log.exception("Could not load HTR model")
        raise


async def load_model_in_background() -> None:
    try:
        await asyncio.to_thread(load_model)
    except Exception:
        # load_model stores the exception for /health and logs its traceback.
        # Consume it here so asyncio does not report an unhandled task exception.
        return


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Start the HTTP server immediately so /health can report model-download
    # and model-loading progress instead of looking offline for several minutes.
    loader = asyncio.create_task(load_model_in_background())
    yield
    if not loader.done():
        loader.cancel()


app = FastAPI(
    title="PDF Study Lab local OCR",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


def prepare_image(raw: bytes) -> Image.Image:
    try:
        image = Image.open(io.BytesIO(raw))
        image = ImageOps.exif_transpose(image).convert("RGB")
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=415, detail="Unsupported or damaged image.") from exc

    width, height = image.size
    longest = max(width, height)
    if longest > MAX_IMAGE_SIDE:
        factor = MAX_IMAGE_SIDE / longest
        image = image.resize(
            (max(1, round(width * factor)), max(1, round(height * factor))),
            Image.Resampling.LANCZOS,
        )
    elif longest < 900:
        factor = min(2.0, 900 / max(1, longest))
        image = image.resize(
            (max(1, round(width * factor)), max(1, round(height * factor))),
            Image.Resampling.LANCZOS,
        )
    return image


def make_prompt(script: str) -> str:
    common = (
        "Transcribe the visible handwriting exactly as written. "
        "Do not translate, paraphrase, summarize, correct grammar, or invent missing words. "
        "Preserve paragraph and line breaks where possible. "
        "Keep Arabic in Arabic script and English in Latin script. "
        "Keep numbers, punctuation, names, and diacritics only when clearly visible. "
        "For unreadable spans, write [غير واضح] for Arabic or [illegible] for English. "
        "Output only the transcription."
    )
    if script == "arabic":
        return "اكتب النص العربي المكتوب بخط اليد كما يظهر تماماً، دون ترجمة أو تلخيص أو تصحيح أو تخمين. حافظ على ترتيب الأسطر والفقرات والأرقام والتشكيل الظاهر. ضع [غير واضح] مكان الكلمات التي لا يمكن قراءتها. أخرج النص فقط."
    if script == "english":
        return (
            "Transcribe only the handwritten English exactly as visible. "
            "Do not translate or infer. Preserve line breaks. Mark unreadable spans [illegible]. "
            "Output only the transcription."
        )
    return common


def run_ocr(image: Image.Image, script: str) -> str:
    if model is None or processor is None:
        raise RuntimeError(load_error or "OCR model is not loaded.")

    messages = [
        {
            "role": "user",
            "content": [
                {"type": "image", "image": image},
                {"type": "text", "text": make_prompt(script)},
            ],
        }
    ]
    prompt = processor.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
    )
    inputs = processor(
        text=[prompt],
        images=[image],
        padding=True,
        return_tensors="pt",
    ).to(model.device)

    with torch.inference_mode():
        output_ids = model.generate(
            **inputs,
            max_new_tokens=2048,
            do_sample=False,
            repetition_penalty=1.03,
        )

    input_length = inputs.input_ids.shape[1]
    generated = output_ids[:, input_length:]
    text = processor.batch_decode(
        generated,
        skip_special_tokens=True,
        clean_up_tokenization_spaces=False,
    )[0]
    return text.strip()


@app.get("/health")
async def health() -> dict[str, Any]:
    status = "ready" if model is not None else "error" if load_error else "loading"
    return {
        "ok": model is not None,
        "ready": model is not None,
        "status": status,
        "model": MODEL_ID,
        "device": device_name,
        "error": load_error,
        "privacy": "Images are processed in this local process and are not stored by this service.",
    }


@app.post("/ocr")
async def ocr(
    file: UploadFile = File(...),
    script: str = Form("auto"),
) -> dict[str, Any]:
    if script not in {"auto", "arabic", "english"}:
        raise HTTPException(status_code=422, detail="script must be auto, arabic, or english.")
    if model is None or processor is None:
        detail = "The local handwriting model is still loading. Check /health and retry when status is ready."
        if load_error:
            detail = "The local handwriting model failed to load: " + load_error
        raise HTTPException(status_code=503, detail=detail)
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="The uploaded image is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Image is too large. Limit: {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )

    image = prepare_image(raw)
    async with inference_lock:
        try:
            text = await asyncio.to_thread(run_ocr, image, script)
        except Exception as exc:
            log.exception("HTR inference failed")
            raise HTTPException(status_code=500, detail=f"Local OCR failed: {exc}") from exc
        finally:
            image.close()

    return {
        "text": text,
        "model": MODEL_ID,
        "script": script,
        "machine_generated": True,
        "verified": False,
    }
