import { ACTIVITY_PDF_MAX_BYTES, extractActivityImport } from "./activity-import.js";

const uploadError = (message, status = 400) => Object.assign(new Error(message), { status });
const tooLarge = () => uploadError("PDF 請使用 50 MB 以下的檔案。", 413);

export async function extractActivityPdf(request, env, callAiContent) {
  const length = request.headers.get("Content-Length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > ACTIVITY_PDF_MAX_BYTES)) throw tooLarge();
  if (!request.body || length === "0") throw uploadError("檔案不可為空。");
  const reader = request.body.getReader();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90000)]);
  const abort = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once:true });
  let total = 0, streamError;
  async function readChunk() {
    signal.throwIfAborted();
    const {value, done} = await reader.read();
    signal.throwIfAborted();
    if (done) {
      if (length !== null && total !== Number(length)) throw uploadError("檔案上傳不完整，請重新選取。");
      return null;
    }
    total += value.byteLength;
    if (total > ACTIVITY_PDF_MAX_BYTES) throw tooLarge();
    return value;
  }
  try {
    const initial = [], magic = new Uint8Array(5);
    while (total < 5) {
      const offset = total, bytes = await readChunk();
      if (!bytes) throw uploadError("檔案不是有效的 PDF。");
      magic.set(bytes.subarray(0, 5 - offset), offset);
      initial.push(bytes);
    }
    if (new TextDecoder().decode(magic) !== "%PDF-") throw uploadError("檔案不是有效的 PDF。");

    // Encode one complete group of three bytes at a time, even across network chunks.
    const marker = "PDF_" + crypto.randomUUID();
    const encoder = new TextEncoder();
    async function* encode(payload) {
      const index = payload.indexOf(marker);
      if (index < 0) throw new Error("Missing PDF body");
      yield encoder.encode(payload.slice(0, index));
      let rest = new Uint8Array(0);
      while (true) {
        const bytes = initial.length ? initial.shift() : await readChunk();
        if (!bytes) break;
        for (let offset = 0; offset < bytes.length; offset += 24576) {
          const next = bytes.subarray(offset, offset + 24576);
          const block = new Uint8Array(rest.length + next.length);
          block.set(rest); block.set(next, rest.length);
          const end = block.length - block.length % 3;
          if (end) yield encoder.encode(btoa(String.fromCharCode(...block.subarray(0, end))));
          rest = block.slice(end);
        }
      }
      if (rest.length) yield encoder.encode(btoa(String.fromCharCode(...rest)));
      yield encoder.encode(payload.slice(index + marker.length));
    }
    function pdfBody(payload) {
      const iterator = encode(payload);
      return new ReadableStream({
        async pull(controller) {
          try {
            const {value, done} = await iterator.next();
            if (done) controller.close(); else controller.enqueue(value);
          } catch (error) { streamError = error; controller.error(error); }
        },
        cancel() { return reader.cancel(); }
      });
    }
    return await extractActivityImport(env, {type:"application/pdf", base64:marker}, callAiContent, 90000, signal, pdfBody);
  } catch (error) { throw streamError || error; }
  finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
  }
}
