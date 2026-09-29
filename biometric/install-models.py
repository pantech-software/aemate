import os, pathlib, shutil, subprocess, zipfile
ROOT = pathlib.Path(os.getenv('MODEL_ROOT', '/models')); ROOT.mkdir(parents=True, exist_ok=True)
def download(url, target):
    if target.exists() and target.stat().st_size > 0: return
    for attempt in range(5):
        try:
            subprocess.run(['curl', '-L', '--fail', '--retry', '3', '--retry-all-errors', '--retry-delay', '2', '-o', str(target), url], check=True)
            if target.stat().st_size > 0: return
        except Exception:
            if target.exists(): target.unlink()
    raise RuntimeError(f'Unable to download model after retries: {url}')
archive = ROOT / 'buffalo_l.zip'
download(os.getenv('INSIGHTFACE_MODEL_URL', 'https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip'), archive)
with zipfile.ZipFile(archive) as z: z.extractall(ROOT / 'models')
pack = ROOT / 'models' / 'buffalo_l'
if not pack.exists():
    pack.mkdir(parents=True, exist_ok=True)
    for model_file in (ROOT / 'models').glob('*.onnx'):
        shutil.move(str(model_file), str(pack / model_file.name))
anti = ROOT / 'best_model_quantized.onnx'
download(os.getenv('ANTISPOOF_MODEL_URL', 'https://github.com/facenox/face-antispoof-onnx/releases/download/v1.0.0/best_model_quantized.onnx'), anti)
assert anti.stat().st_size > 10000
print('Installed open-source models')
