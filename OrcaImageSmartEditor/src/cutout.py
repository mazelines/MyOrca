"""One local background removal. No network access or implicit model downloads."""
import hashlib
import os
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageChops


def main():
    weights = Path(os.environ["LOCALAPPDATA"]) / "OrcaImageSmartEditor" / "birefnet-v2-lite.onnx"
    with weights.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != "08a79f86414a7807655ac9e36d89db81aedc0f4e947349a5d8171bfb4a513f5f":
            raise ValueError("Invalid model")
    with Image.open(sys.argv[1], formats=["PNG"]) as image:
        if image.width * image.height > 64000000 or max(image.size) > 16384:
            raise ValueError("Image too large")
        rgba = image.convert("RGBA")
    # Only model input is resized. Preserve original RGB, resolution and existing transparency.
    sample = rgba.resize((1024, 1024), Image.Resampling.BILINEAR)
    rgb = Image.new("RGB", sample.size, "white")
    rgb.paste(sample, mask=sample.getchannel("A"))
    pixels = np.asarray(rgb, dtype=np.float32) / 255
    pixels -= (.485, .456, .406)
    pixels /= (.229, .224, .225)
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(8, os.cpu_count() or 1)
    model = ort.InferenceSession(str(weights), options, providers=["CPUExecutionProvider"])
    logits = model.run(["output_image"], {"input_image": pixels.transpose(2, 0, 1)[None]})[0][0, 0]
    mask = 255 / (1 + np.exp(-np.clip(logits, -40, 40)))
    alpha = Image.fromarray(mask.round().astype(np.uint8)).resize(rgba.size, Image.Resampling.LANCZOS)
    rgba.putalpha(ImageChops.multiply(rgba.getchannel("A"), alpha))
    rgba.save(sys.argv[2], format="PNG", compress_level=2)


if __name__ == "__main__":
    main()
