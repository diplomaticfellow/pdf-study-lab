# Local Arabic / English handwritten OCR

This service runs the open-weight **Arabic-English Handwritten OCR v3** model on your own machine. It is separate from the Vite app because a 3B-parameter vision-language model should not be downloaded into every browser session.

- Model: `sherif1313/Arabic-English-handwritten-OCR-v3`
- Model license: Apache-2.0 (check the model and training-data terms before redistribution)
- Pinned model revision: `a404b5b` (override with `OCR_MODEL_REVISION` if deliberately changing it)
- Base: Qwen2.5-VL-3B-Instruct
- Model download: approximately 7.5 GB
- Input: one page/photo image at a time
- Service binds to `127.0.0.1:8765`; uploaded images are processed in memory and are not written to disk.
- Transcriptions are drafts and must be corrected by a human.
- The model author's loading example requires Transformers `trust_remote_code=True`. This permits Python code from the pinned Hugging Face repository revision to execute locally. Keep the revision pinned and review the model repository before changing it.

The model publisher reports strong Arabic/English handwriting results, but its headline figures are publisher-reported and are not a guarantee for your handwriting, notebook layout, or scans. The UI does not treat confidence as proof of correctness.

## Fedora setup

From the repository root:

```bash
python3 -m venv services/ocr/.venv
source services/ocr/.venv/bin/activate
python -m pip install --upgrade pip
```

Install PyTorch first. Choose the build that matches your hardware on the official selector:

https://pytorch.org/get-started/locally/

For CPU-only:

```bash
python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

Then install the service dependencies and start it:

```bash
python -m pip install -r services/ocr/requirements.txt
python -m uvicorn services.ocr.app:app --host 127.0.0.1 --port 8765
```

The first start downloads the model from Hugging Face into the normal local Hugging Face cache. It is a large download and requires sufficient RAM/VRAM. CPU inference works but is slower. A CUDA GPU is strongly recommended for regular handwritten page batches.

## Lower-memory model

The publisher also provides a 4-bit variant, around 2.5 GB:

`sherif1313/Arabic-handwritten-OCR-4bit-Qwen2.5-VL-3B-v3`

To try it, start the service with:

```bash
OCR_MODEL_ID=sherif1313/Arabic-handwritten-OCR-4bit-Qwen2.5-VL-3B-v3 \
  python -m uvicorn services.ocr.app:app --host 127.0.0.1 --port 8765
```

The publisher warns that quantization can materially reduce recognition quality on complex handwriting. Prefer the full-precision model when the machine can run it.

## Health check

```bash
curl http://127.0.0.1:8765/health
```

The Study Lab import screen checks this endpoint before enabling handwritten OCR. No cloud OCR provider or API key is used.
