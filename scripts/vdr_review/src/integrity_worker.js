// MIT. Verify the screen inventory, unpack and check FURUNO blocks (the jobs of
// furuno.js) and check HLD-B files for the index (hldb.js), on a background
// thread. Read the immutable File here so queued jobs do not retain a copy of
// every large HLD-B recording or block; small files come as bytes, read by the
// page.
const inputsSeen = new Map(); // digital and analog input settings already read, the same in most blocks
self.onmessage = async ({ data }) => {
  let result;
  try {
    const { path, md5, locale } = data;
    if (locale) try { VDRI18n.setLocale(locale); } catch (_) { /* Keep the previous locale. */ }
    if (data.name) {
      const r = await (VDRFuruno.JOBS[data.name] || VDRHldb.JOBS[data.name])(data.job, VDRPackage.sha256, inputsSeen);
      if (r.r?.errors) r.r.errors = r.r.errors.map(x => ({ ...x, error: VDRI18n.plainError(x.error) }));
      if (r.r?.unread) r.r.unread.error = VDRI18n.plainError(r.r.unread.error);
      self.postMessage({ id: data.id, r });
      return;
    }
    const buffer = data.buffer instanceof Blob ? await data.buffer.arrayBuffer() : data.buffer;
    const hash = await VDRPackage.sha256(buffer);
    const r = VDRHldb.parseScreen(new Uint8Array(buffer), path, md5);
    result = { hash, r };
  } catch (e) {
    result = { error: VDRI18n.plainError(e, data?.path ?? data?.job?.path) };
  }
  if (data?.id != null) result.id = data.id;
  self.postMessage(result);
};
