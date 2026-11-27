// Hands a downloaded file to the user.
//
// Inside the AE Global mobile app (a React Native WebView) blob links cannot
// be downloaded, so the file is passed to the native side, which saves and
// shares it. In a normal browser a temporary link is clicked.

type NativeBridge = { postMessage: (message: string) => void };
const nativeBridge = (): NativeBridge | undefined => (window as any).ReactNativeWebView;

export const isInsideMobileApp = () => Boolean(nativeBridge());

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(blob);
  });
}

export async function saveBlob(blob: Blob, filename: string) {
  const bridge = nativeBridge();
  if (bridge) {
    bridge.postMessage(JSON.stringify({ type: 'download', filename, mimeType: blob.type || 'application/octet-stream', base64: await toBase64(blob) }));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
