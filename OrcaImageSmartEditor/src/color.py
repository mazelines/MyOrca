"""Single export job. Read unpremultiplied RGBA, return the corrected RGBA on stdout."""
import sys
import torch


@torch.inference_mode()
def main():
    brightness, contrast, highlights, shadows, saturation, warmth, tint = map(float, sys.argv[1:])
    strength = 2 ** (contrast / 75)
    offset = 127.5 * (1 - strength) + brightness
    sat = (1 + saturation / 100) * strength
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable")
    print(torch.cuda.get_device_name(0), file=sys.stderr)
    bias = torch.tensor([warmth * .52 + tint * .16, -tint * .4, -warmth * .52 + tint * .16], device="cuda")
    while raw := sys.stdin.buffer.read(4 * 1024 * 1024):
        rgba = torch.frombuffer(bytearray(raw), dtype=torch.uint8).view(-1, 4).to("cuda")
        rgb = rgba[:, :3].float()
        luma = rgb[:, 0:1] * .2126 + rgb[:, 1:2] * .7152 + rgb[:, 2:3] * .0722
        v = luma / 255
        tone = shadows * (1 - v).square() + highlights * v.square()
        result = luma * strength + offset + tone + (rgb - luma) * sat + bias
        rgba[:, :3] = torch.where(rgba[:, 3:4] > 0, result.round().clamp(0, 255), rgb).byte()
        sys.stdout.buffer.write(rgba.cpu().numpy().tobytes())


if __name__ == "__main__":
    main()
