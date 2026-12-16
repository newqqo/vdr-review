// MIT. Verify the screen inventory on a background thread. Read the immutable
// File here so queued jobs do not retain a copy of every large HLD-B recording.
self.onmessage = async ({ data }) => {
  let result;
  try {
    const { path, md5, locale } = data;
    if (locale) try { VDRI18n.setLocale(locale); } catch (_) { /* Keep the previous locale. */ }
    const buffer = data.buffer instanceof Blob ? await data.buffer.arrayBuffer() : data.buffer;
    const hash = await VDRProject.sha256(buffer);
    const r = VDRHldb.parseScreen(new Uint8Array(buffer), path, md5);
    result = { hash, r };
  } catch (e) {
    const { message, i18nKey, i18nParams, i18nParamKeys } = e;
    result = { error: { message, i18nKey, i18nParams, i18nParamKeys } };
  }
  if (data?.id != null) result.id = data.id;
  self.postMessage(result);
};
