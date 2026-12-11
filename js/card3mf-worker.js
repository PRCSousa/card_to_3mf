importScripts('./earcut.min.js', './card3mf.js');

self.onmessage = async (e) => {
  const { id, grayBuffer, params, width, height } = e.data;
  try {
    const gray = new Float32Array(grayBuffer);
    const result = await self.Card3MF.generateVector3mf(gray, params, width, height);
    const zipBuffer = result.zipBytes.buffer;
    self.postMessage(
      { id, ok: true, zipBuffer, filename: result.filename, stats: result.stats },
      [zipBuffer]
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
};
