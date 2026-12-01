// ==========================================
// ANIME WARLORDS — Binary Asset Bundle Loader
// Decodes assets/bundle.pak in memory into Blob URLs
// ==========================================

const XOR_KEY = new TextEncoder().encode('AW_STARLIGHT_2026_PAK_KEY!#');
const assetUrlMap = new Map();

function xorDecode(bytes) {
  const klen = XOR_KEY.length;
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ XOR_KEY[i % klen];
  }
  return out;
}

export async function loadAssetBundle(url = 'assets/bundle.pak?v=33', onProgress = null) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const total = Number(resp.headers.get('content-length')) || 0;
    let buffer;

    if (resp.body && total > 0 && onProgress) {
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress(Math.min(100, Math.round((received / total) * 100)));
      }
      const merged = new Uint8Array(received);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.length;
      }
      buffer = merged.buffer;
    } else {
      buffer = await resp.arrayBuffer();
      if (onProgress) onProgress(100);
    }

    const view = new DataView(buffer);
    const magic = String.fromCharCode(
      view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)
    );
    if (magic !== 'AWPK') throw new Error('Invalid bundle header');

    const manifestLen = view.getUint32(4, true);
    const manifestBytes = new Uint8Array(buffer, 8, manifestLen);
    const manifestStr = new TextDecoder().decode(xorDecode(manifestBytes));
    const manifest = JSON.parse(manifestStr);

    const payloadStart = 8 + manifestLen;
    for (const [path, mime, offset, length] of manifest) {
      const encSlice = new Uint8Array(buffer, payloadStart + offset, length);
      const rawBytes = xorDecode(encSlice);
      const blob = new Blob([rawBytes], { type: mime });
      assetUrlMap.set(path, URL.createObjectURL(blob));
    }

    return true;
  } catch (err) {
    console.warn('Asset bundle fallback to direct paths:', err);
    return false;
  }
}

export function resolveAsset(path) {
  return assetUrlMap.get(path) || path;
}

export function hydrateGameAssets(characters, stages) {
  for (const c of characters) {
    if (c.img && assetUrlMap.has(c.img)) c.img = assetUrlMap.get(c.img);
    if (c.voice && assetUrlMap.has(c.voice)) c.voice = assetUrlMap.get(c.voice);
  }
  for (const s of stages) {
    if (s.img && assetUrlMap.has(s.img)) s.img = assetUrlMap.get(s.img);
  }
}
