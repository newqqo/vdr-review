// MIT. Verify the screen inventory, and unpack and check FURUNO blocks, on a
// background thread. Read the immutable File here so queued jobs do not retain
// a copy of every large HLD-B recording or block.
const plainError = ({ message, i18nKey, i18nParams, i18nParamKeys }) => ({ message, i18nKey, i18nParams, i18nParamKeys });
const inputsSeen = new Map(); // digital and analog input settings already read, the same in most blocks
self.onmessage = async ({ data }) => {
  let result;
  try {
    const { path, md5, locale } = data;
    if (locale) try { VDRI18n.setLocale(locale); } catch (_) { /* Keep the previous locale. */ }
    if (data.furuno) {
      const r = await VDRFuruno.JOBS[data.furuno](data.job, VDRProject.sha256, inputsSeen);
      // An Error loses its message key on the way to the page.
      if (r.r?.errors) r.r.errors = r.r.errors.map(x => ({ ...x, error: plainError(x.error) }));
      self.postMessage({ id: data.id, r });
      return;
    }
    const buffer = data.buffer instanceof Blob ? await data.buffer.arrayBuffer() : data.buffer;
    const hash = await VDRProject.sha256(buffer);
    const r = VDRHldb.parseScreen(new Uint8Array(buffer), path, md5);
    result = { hash, r };
  } catch (e) {
    result = { error: plainError(e) };
  }
  if (data?.id != null) result.id = data.id;
  self.postMessage(result);
};
