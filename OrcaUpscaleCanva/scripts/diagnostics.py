"""Check CUDA, Python dependencies, and Real-ESRGAN models for Orca UpscaleCanva."""
import argparse
import importlib
import json
import platform
import sys
from pathlib import Path

REQUIRED_MODELS = ["RealESRGAN_x2plus.pth", "RealESRGAN_x4plus_anime_6B.pth"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        import torch

        for module in ("torchvision", "numpy", "PIL.Image", "spandrel"):
            importlib.import_module(module)
        if not torch.cuda.is_available():
            raise RuntimeError(
                "NVIDIA CUDA를 사용할 수 없습니다. 그래픽 드라이버를 설치하거나 업데이트한 뒤 다시 시도해 주세요."
            )
        with torch.inference_mode():
            layer = torch.nn.Conv2d(3, 3, 3, padding=1).cuda()
            out = layer(torch.zeros(1, 3, 8, 8, device="cuda"))
            torch.cuda.synchronize()
            assert out.is_cuda and out.shape == (1, 3, 8, 8)
        missing_models = [name for name in REQUIRED_MODELS if not (args.models_dir / name).is_file()]
        report = {
            "ready": len(missing_models) == 0,
            "python": platform.python_version(),
            "pythonExecutable": sys.executable,
            "torch": torch.__version__,
            "cudaRuntime": torch.version.cuda,
            "gpu": torch.cuda.get_device_name(0),
            "computeCapability": list(torch.cuda.get_device_capability(0)),
            "vramBytes": torch.cuda.get_device_properties(0).total_memory,
            "cudaAvailable": True,
            "cudaVerified": True,
            "modelsDir": str(args.models_dir),
            "missingModels": missing_models,
        }
        print(json.dumps(report, ensure_ascii=False))
        return 0 if report["ready"] else 2
    except Exception as exc:
        print(json.dumps({"ready": False, "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    sys.exit(main())
