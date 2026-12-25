"""Single export job. Read unpremultiplied RGBA, return the corrected RGBA on stdout."""
import base64
import sys
import torch


@torch.inference_mode()
def main():
    brightness, contrast, highlights, shadows, saturation, warmth, tint = map(float, sys.argv[1:8])
    strength = 2 ** (contrast / 75)
    offset = 127.5 * (1 - strength) + brightness
    sat = (1 + saturation / 100) * strength
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable")
    print(torch.cuda.get_device_name(0), file=sys.stderr)
    lut = None
    if len(sys.argv) > 8:
        raw_lut = base64.b64decode(sys.argv[8], validate=True)
        lut = torch.tensor(list(raw_lut), dtype=torch.uint8, device="cuda").view(3, 256)
        channels = torch.arange(3, device="cuda")
    # A single rounding difference before a steep curve can select a very
    # different LUT entry. Match JS double arithmetic and operation order.
    dtype = torch.float64 if lut is not None else torch.float32
    basic = any((brightness, contrast, highlights, shadows, saturation, warmth, tint))
    bias = torch.tensor([warmth * .52 + tint * .16, -tint * .4, -warmth * .52 + tint * .16],
                        device="cuda", dtype=dtype)
    while raw := sys.stdin.buffer.read(4 * 1024 * 1024):
        rgba = torch.frombuffer(bytearray(raw), dtype=torch.uint8).view(-1, 4).to("cuda")
        result = rgba[:, :3]
        if basic:
            rgb = result.to(dtype)
            luma = rgb[:, 0:1] * .2126 + rgb[:, 1:2] * .7152 + rgb[:, 2:3] * .0722
            v = luma / 255
            tone = shadows * (1 - v) * (1 - v) + highlights * v * v
            result = luma * strength + offset + tone + (rgb - luma) * sat + bias
            result = result.round().clamp(0, 255).byte()
        if lut is not None:
            result = lut[channels, result.long()]
        rgba[:, :3] = torch.where(rgba[:, 3:4] > 0, result, rgba[:, :3])
        sys.stdout.buffer.write(rgba.cpu().numpy().tobytes())


if __name__ == "__main__":
    main()
