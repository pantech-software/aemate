import crypto from 'node:crypto';
import { env } from '../config/env.js';

export type FaceVerificationResult = { verificationId: string; faceVerified: boolean; livenessVerified: boolean; provider: string; providerReferenceId?: string; embedding?: number[]; similarity?: number; confidence?: number; errorCode?: string; modelVersion?: string; livenessModelVersion?: string };
export type LivenessSession = { sessionId: string; provider: string; region?: string };
export type LivenessVerification = FaceVerificationResult & { providerFaceId?: string; collectionId?: string };
export interface FaceVerificationProvider {
  readonly name: string; readonly configured: boolean;
  register(input: { employeeId: string; captureToken: string }): Promise<FaceVerificationResult>;
  verifyAttendance(input: { employeeId: string; providerReferenceId?: string | null; captureToken: string; embedding?: number[] }): Promise<FaceVerificationResult>;
  createLivenessSession(): Promise<LivenessSession>;
  completeLivenessAndMatch(input: { sessionId: string; providerFaceId?: string | null }): Promise<LivenessVerification>;
  enrollFromLiveness(input: { sessionId: string; employeeId: string }): Promise<LivenessVerification & { providerFaceId: string; collectionId: string }>;
  collectionStatus(): Promise<'CONFIGURED' | 'ERROR'>; ensureCollection(): Promise<void>;
}
function providerError(message: string, status = 503, code = 'MODEL_UNAVAILABLE') { return Object.assign(new Error(message), { status, code }); }
const providerFailureCodes = new Set(['FACE_NOT_DETECTED', 'MULTIPLE_FACES', 'LOW_FACE_QUALITY', 'LIVENESS_FAILED', 'FACE_MISMATCH', 'FACE_NOT_REGISTERED', 'MODEL_UNAVAILABLE']);
function safeProviderDetail(result: any): string | undefined {
  if (typeof result?.detail === 'string') return result.detail;
  if (result?.detail && typeof result.detail.code === 'string') return result.detail.code;
  if (Array.isArray(result?.detail)) return result.detail.map((item: any) => item?.msg).filter(Boolean).join('; ') || undefined;
  if (typeof result?.error === 'string') return result.error;
  return undefined;
}
function safeProviderDiagnostics(result: any): unknown {
  const detail = result?.detail;
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return safeProviderDetail(result);
  return {
    code: typeof detail.code === 'string' ? detail.code : undefined,
    reason: typeof detail.reason === 'string' ? detail.reason : undefined,
    score: typeof detail.score === 'number' ? detail.score : undefined,
    probability: typeof detail.probability === 'number' ? detail.probability : undefined,
    threshold: typeof detail.threshold === 'number' ? detail.threshold : undefined,
    modelLoaded: typeof detail.modelLoaded === 'boolean' ? detail.modelLoaded : undefined,
  };
}
function keyBytes() { return crypto.createHash('sha256').update(env.BIOMETRIC_ENCRYPTION_KEY ?? 'disabled').digest(); }
export function encryptEmbedding(embedding: number[]) { const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(), iv); const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(embedding))), cipher.final()]); return { embeddingCiphertext: ciphertext, embeddingIv: iv, embeddingTag: cipher.getAuthTag(), embeddingKeyVersion: 'v1' }; }
export function decryptEmbedding(input: any) { if (!input.embeddingCiphertext || !input.embeddingIv || !input.embeddingTag) throw providerError('Encrypted face template is missing', 422, 'FACE_NOT_REGISTERED'); const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(), input.embeddingIv); decipher.setAuthTag(input.embeddingTag); return JSON.parse(Buffer.concat([decipher.update(Buffer.from(input.embeddingCiphertext)), decipher.final()]).toString()) as number[]; }
class HttpOpenSourceFaceProvider implements FaceVerificationProvider {
  readonly name: string = 'OPEN_SOURCE_AI'; readonly configured = Boolean(env.FACE_PROVIDER === 'OPEN_SOURCE_AI' && env.FACE_API_URL && env.FACE_API_KEY && env.BIOMETRIC_ENCRYPTION_KEY);
  private async call(path: string, body?: unknown) {
    if (!this.configured) { console.error('[FACE_PROVIDER_ERROR]', JSON.stringify({ path, reason: 'provider_not_configured' })); throw providerError('Open-source biometric service is not configured'); }
    let response: Response;
    try { response = await fetch(`${env.FACE_API_URL}${path}`, { method: body ? 'POST' : 'GET', headers: { ...(env.FACE_API_KEY ? { 'x-biometric-key': env.FACE_API_KEY } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) }); }
    catch (error) { console.error('[FACE_PROVIDER_ERROR]', JSON.stringify({ path, reason: 'request_failed', message: error instanceof Error ? error.message : String(error) })); throw providerError('Open-source biometric service is unavailable'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = safeProviderDetail(result) ?? 'Biometric verification failed';
      const code = providerFailureCodes.has(detail) ? detail : (response.status === 422 ? 'FACE_PROCESSING_FAILED' : (result.code ?? 'MODEL_UNAVAILABLE'));
      if (process.env.NODE_ENV !== 'production') console.error('[FACE_PROVIDER_ERROR]', JSON.stringify({ url: `${env.FACE_API_URL}${path}`, path, reason: 'provider_rejected_request', status: response.status, responseContentType: response.headers.get('content-type'), requestContentType: body ? 'application/json' : undefined, requestFields: body && typeof body === 'object' ? Object.keys(body) : [], responseDetail: safeProviderDiagnostics(result), code }));
      throw providerError(detail, response.status, code);
    }
    return result;
  }
  async register(input: { employeeId: string; captureToken: string }) { return this.call('/v1/register', { employee_id: input.employeeId, image: input.captureToken }) as Promise<FaceVerificationResult>; }
  async verifyAttendance(input: { employeeId: string; providerReferenceId?: string | null; captureToken: string; embedding?: number[] }) { return this.call('/v1/verify', { employee_id: input.employeeId, image: input.captureToken, registered_embedding: input.embedding, match_threshold: env.FACE_MATCH_THRESHOLD }) as Promise<FaceVerificationResult>; }
  async createLivenessSession() { return { sessionId: crypto.randomUUID(), provider: this.name }; }
  async completeLivenessAndMatch(): Promise<never> { throw providerError('Use direct server-side image verification'); }
  async enrollFromLiveness(): Promise<never> { throw providerError('Use direct server-side image registration'); }
  async collectionStatus() { try { await this.call('/health'); return 'CONFIGURED'; } catch { return 'ERROR'; } }
  async ensureCollection() { await this.call('/health'); }
}
class DisabledFaceProvider extends HttpOpenSourceFaceProvider { override readonly name: string = 'disabled'; override readonly configured = false; }
export const faceProvider: FaceVerificationProvider = env.FACE_PROVIDER === 'OPEN_SOURCE_AI' ? new HttpOpenSourceFaceProvider() : new DisabledFaceProvider();
