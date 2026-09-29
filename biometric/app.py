import base64, logging, os, uuid
import cv2, numpy as np, onnxruntime as ort
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from insightface.app import FaceAnalysis

API_KEY=os.environ.get('FACE_API_KEY',''); MODEL_ROOT=os.environ.get('MODEL_ROOT','/models'); ANTI_PATH=os.environ.get('LIVENESS_MODEL_PATH',f'{MODEL_ROOT}/best_model_quantized.onnx')
MATCH_THRESHOLD=float(os.environ.get('FACE_MATCH_THRESHOLD','0.72')); LIVENESS_THRESHOLD=float(os.environ.get('LIVENESS_THRESHOLD','0.80'))
MODEL_VERSION=os.environ.get('FACE_MODEL_VERSION','insightface-buffalo_l'); LIVENESS_VERSION=os.environ.get('LIVENESS_MODEL_VERSION','minifasnetv2-se-facenox')
app=FastAPI(docs_url=None,redoc_url=None); face_app=None; anti_session=None
logger=logging.getLogger('ae-biometric')
logging.basicConfig(level=logging.INFO,format='%(asctime)s %(levelname)s %(name)s %(message)s')

@app.middleware('http')
async def log_failures(request, call_next):
    try:
        response=await call_next(request)
        if response.status_code >= 400:
            logger.error('biometric request failed method=%s path=%s status=%s',request.method,request.url.path,response.status_code)
        return response
    except Exception:
        logger.exception('biometric request crashed method=%s path=%s',request.method,request.url.path)
        raise
class ImageRequest(BaseModel):
    image:str=Field(min_length=32,max_length=1400000); employee_id:str=Field(min_length=2,max_length=32); registered_embedding:list[float]|None=None; match_threshold:float|None=None
def auth(key):
    if not API_KEY or key!=API_KEY: raise HTTPException(401,'Unauthorized biometric service')
def load_models():
    global face_app,anti_session
    if face_app is None:
        pack=os.path.join(MODEL_ROOT,'models','buffalo_l')
        if not os.path.isdir(pack) or not os.listdir(pack): raise RuntimeError(f'InsightFace model pack is missing: {pack}')
        face_app=FaceAnalysis(name='buffalo_l',root=MODEL_ROOT,providers=['CPUExecutionProvider']); face_app.prepare(ctx_id=0,det_size=(640,640))
    if anti_session is None:
        if not os.path.exists(ANTI_PATH): raise RuntimeError('Liveness model is missing')
        anti_session=ort.InferenceSession(ANTI_PATH,providers=['CPUExecutionProvider'])
def decode(data):
    try:
        raw=base64.b64decode(data.split(',',1)[-1],validate=True); image=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
        if image is None: raise ValueError()
        return image
    except Exception: raise HTTPException(422,'Invalid image capture')
def inspect(image):
    load_models(); faces=face_app.get(image)
    if not faces: raise HTTPException(422,'FACE_NOT_DETECTED')
    if len(faces)!=1: raise HTTPException(422,'MULTIPLE_FACES')
    face=faces[0]; x1,y1,x2,y2=[int(v) for v in face.bbox]; crop=image[max(0,y1):min(image.shape[0],y2),max(0,x1):min(image.shape[1],x2)]
    if crop.size==0 or min(crop.shape[:2])<80: raise HTTPException(422,'LOW_FACE_QUALITY')
    gray=cv2.cvtColor(crop,cv2.COLOR_BGR2GRAY)
    if float(face.det_score)<0.60 or float(gray.std())<12 or float(cv2.Laplacian(gray,cv2.CV_64F).var())<20: raise HTTPException(422,'LOW_FACE_QUALITY')
    inp=anti_session.get_inputs()[0]
    rgb=cv2.cvtColor(crop,cv2.COLOR_BGR2RGB)
    size=128; ratio=size/max(rgb.shape[:2]); interpolation=cv2.INTER_LANCZOS4 if ratio>1 else cv2.INTER_AREA
    scaled=cv2.resize(rgb,(int(rgb.shape[1]*ratio),int(rgb.shape[0]*ratio)),interpolation=interpolation)
    pad_w=size-scaled.shape[1]; pad_h=size-scaled.shape[0]
    padded=cv2.copyMakeBorder(scaled,pad_h//2,pad_h-pad_h//2,pad_w//2,pad_w-pad_w//2,cv2.BORDER_REFLECT_101)
    tensor=(padded.astype(np.float32)/255.0).transpose(2,0,1)[None,...]
    logits=anti_session.run(None,{inp.name:tensor})[0].reshape(-1)
    live_score=float(logits[0]-logits[1]); probs=np.exp(logits-logits.max()); probs/=probs.sum(); live_probability=float(probs[0])
    if live_score<LIVENESS_THRESHOLD:
        raise HTTPException(422,{'code':'LIVENESS_FAILED','reason':'score_below_threshold','score':round(live_score,4),'probability':round(live_probability,4),'threshold':LIVENESS_THRESHOLD,'modelLoaded':True})
    emb=np.asarray(face.embedding,dtype=np.float32); emb/=max(float(np.linalg.norm(emb)),1e-8)
    return emb.tolist(),live_probability
@app.get('/health')
def health(x_biometric_key:str|None=Header(default=None)):
    auth(x_biometric_key)
    try: load_models(); return {'status':'ok','provider':'OPEN_SOURCE_AI','modelsReady':True,'modelVersion':MODEL_VERSION,'livenessModelVersion':LIVENESS_VERSION}
    except Exception as exc: raise HTTPException(503,f'MODEL_UNAVAILABLE: {exc}')
@app.post('/v1/register')
def register(body:ImageRequest,x_biometric_key:str|None=Header(default=None)):
    auth(x_biometric_key); emb,live=inspect(decode(body.image)); return {'verificationId':str(uuid.uuid4()),'provider':'OPEN_SOURCE_AI','faceVerified':True,'livenessVerified':True,'embedding':emb,'confidence':live,'modelVersion':MODEL_VERSION,'livenessModelVersion':LIVENESS_VERSION}
@app.post('/v1/verify')
def verify(body:ImageRequest,x_biometric_key:str|None=Header(default=None)):
    auth(x_biometric_key)
    if not body.registered_embedding: raise HTTPException(422,'FACE_NOT_REGISTERED')
    emb,live=inspect(decode(body.image)); registered=np.asarray(body.registered_embedding,dtype=np.float32); registered/=max(float(np.linalg.norm(registered)),1e-8); similarity=float(np.dot(np.asarray(emb),registered)); threshold=body.match_threshold if body.match_threshold is not None else MATCH_THRESHOLD
    if similarity<threshold: raise HTTPException(422,'FACE_MISMATCH')
    return {'verificationId':str(uuid.uuid4()),'provider':'OPEN_SOURCE_AI','faceVerified':True,'livenessVerified':True,'similarity':similarity,'confidence':live,'modelVersion':MODEL_VERSION,'livenessModelVersion':LIVENESS_VERSION}
