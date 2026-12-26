// Camera barcode scanning. Uses the browser's BarcodeDetector where it exists (Chrome on Android, ChromeOS, macOS)
// and falls back to ZXing (pure JS, code-split, works offline once cached) everywhere else.
// openCameraScanner({ continuous }) → resolves with the first code (or null). In continuous mode every code is
// passed to onCode() and the dialog stays open until the cashier closes it (fast basket scanning on a phone).
import { useEffect, useRef, useState } from 'preact/hooks';
import { openModal, Modal } from './overlay.jsx';
import { Icon, Btn } from './kit.jsx';
import { beep } from '../lib/sound.js';
import { t } from '../i18n/index.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

/** Pick a decoder: native BarcodeDetector, or ZXing. Returns { name, detect(canvasOrVideo) → string|null }. */
export async function makeDecoder() {
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats?.();
      const formats = supported ? FORMATS.filter((f) => supported.includes(f)) : FORMATS;
      if (formats.length) {
        const bd = new window.BarcodeDetector({ formats });
        return { name: 'native', detect: async (src) => { const r = await bd.detect(src); return r[0]?.rawValue || null; } };
      }
    } catch { /* fall through to ZXing */ }
  }
  const Z = await import('@zxing/library');
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.QR_CODE]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader();
  reader.setHints(hints);
  return {
    name: 'zxing',
    detect: async (canvas) => {
      try {
        const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
        return reader.decode(bmp).getText();
      } catch { return null; } finally { reader.reset(); }
    }
  };
}

export const openCameraScanner = (opts = {}) => openModal((close) => <CameraDialog close={close} {...opts} />);

function CameraDialog({ close, continuous = false, onCode, title }) {
  const video = useRef();
  const canvas = useRef();
  const [err, setErr] = useState('');
  const [engine, setEngine] = useState('');
  const [last, setLast] = useState('');
  const [count, setCount] = useState(0);
  const [torch, setTorch] = useState(null); // null = not supported
  const stream = useRef(null);

  useEffect(() => {
    let stop = false, timer = 0, lastCode = '', lastAt = 0;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr(t('This browser cannot use the camera. Use a USB or Bluetooth scanner, or type the barcode.')); return; }
      try {
        stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) {
        setErr(e?.name === 'NotAllowedError' ? t('Camera permission was refused. Allow the camera for this site in the browser settings and try again.') : t('No camera was found on this device.'));
        return;
      }
      if (stop) return stream.current.getTracks().forEach((x) => x.stop());
      const v = video.current; v.srcObject = stream.current; v.setAttribute('playsinline', ''); await v.play().catch(() => {});
      const track = stream.current.getVideoTracks()[0];
      if (track?.getCapabilities?.().torch) setTorch(false);
      const dec = await makeDecoder();
      setEngine(dec.name);
      const c = canvas.current; const ctx = c.getContext('2d', { willReadFrequently: true });
      const tick = async () => {
        if (stop) return;
        if (v.readyState >= 2 && v.videoWidth) {
          // decode the centre band only: faster, and matches the guide box the cashier aims with
          const w = v.videoWidth, h = v.videoHeight, bw = Math.round(w * 0.8), bh = Math.round(h * 0.5);
          c.width = bw; c.height = bh;
          ctx.drawImage(v, (w - bw) / 2, (h - bh) / 2, bw, bh, 0, 0, bw, bh);
          const code = await dec.detect(c).catch(() => null);
          const now = Date.now();
          if (code && (code !== lastCode || now - lastAt > 1800)) {
            lastCode = code; lastAt = now;
            beep('scan');
            navigator.vibrate?.(40);
            if (!continuous) { close(code); return; }
            setLast(code); setCount((n) => n + 1); onCode?.(code);
          }
        }
        timer = setTimeout(tick, dec.name === 'native' ? 90 : 160);
      };
      tick();
    })();
    return () => { stop = true; clearTimeout(timer); stream.current?.getTracks().forEach((x) => x.stop()); };
  }, []);

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track) return;
    try { await track.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch); } catch { setTorch(null); }
  };

  return (
    <Modal title={title || t('Scan with camera')} icon="camera" onClose={() => close(null)} class="cam-modal"
      footer={<>
        {torch !== null && <Btn icon="sun" onClick={toggleTorch}>{torch ? t('Light off') : t('Light on')}</Btn>}
        <span class="spacer" />
        <Btn variant={continuous ? 'primary' : ''} onClick={() => close(null)}>{continuous ? t('Done') : t('Cancel')}</Btn>
      </>}>
      {err ? <div class="cam-err"><Icon name="alert" size={22} /><span>{err}</span></div> : (
        <div class="cam-view">
          <video ref={video} muted playsInline aria-label={t('Camera preview')} />
          <div class="cam-guide" aria-hidden="true"><i /></div>
          <div class="cam-status">
            {continuous && count > 0 ? <span><b class="mono">{count}</b> {t('scanned')} · <span class="mono">{last}</span></span> : <span>{t('Hold the barcode inside the box')}</span>}
            {engine && <span class="mute">{engine === 'native' ? t('Built-in scanner') : t('Software scanner')}</span>}
          </div>
        </div>
      )}
      <canvas ref={canvas} hidden />
    </Modal>
  );
}
