import {LIMITS, base64, boundedBytes, raster, fail} from './policy.mjs';
import {modelStudioBase} from '../model-studio.js';

const sizes = {'1:1':'1024x1024','3:4':'768x1024','4:5':'1024x1280','9:16':'864x1536','16:9':'1536x864'};

export async function generateImage({env, config, prompt, references, ratio, fetcher=fetch}) {
  const base = modelStudioBase(env);
  if (!base) fail('AI_ADS_PROVIDER_NOT_CONFIGURED', 503);
  const signal = AbortSignal.timeout(LIMITS.timeoutMs);
  try {
    const response = await fetcher(base + '/images/generations', {
      method:'POST', redirect:'error', signal,
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + env.DASHSCOPE_API_KEY},
      body:JSON.stringify({
        model:config.model, prompt, n:1, response_format:'b64_json', size:sizes[ratio || '1:1'],
        ...(references.length ? {image:references.map(asset=>'data:'+asset.mimeType+';base64,'+base64(asset.bytes))} : {})
      })
    });
    const bytes = await boundedBytes(response.body, LIMITS.responseBytes);
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!response.ok) {
      const definite = [400,401,403,404].includes(response.status) && Boolean(body.error?.code) && !body.data && !body.usage;
      if (definite) throw Object.assign(new Error('AI_ADS_PROVIDER_REJECTED'), {code:'AI_ADS_PROVIDER_REJECTED', status:502, definite});
      fail('AI_ADS_PROVIDER_RESULT_UNCERTAIN', 502);
    }
    const data = body.data?.[0]?.b64_json;
    if (body.data?.length !== 1 || typeof data !== 'string' || data.length > Math.ceil(LIMITS.outputBytes/3)*4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail('AI_ADS_PROVIDER_OUTPUT_INVALID',502);
    const output = Uint8Array.from(atob(data), char=>char.charCodeAt(0));
    let dimensions;
    try { dimensions = raster(output, null, LIMITS.outputBytes); }
    catch { fail('AI_ADS_PROVIDER_OUTPUT_INVALID',502); }
    const usage = {};
    for (const key of ['input_tokens','output_tokens','total_tokens']) {
      const value = body.usage?.[key];
      if (Number.isSafeInteger(value) && value >= 0) usage[key] = value;
    }
    return {bytes:output, ...dimensions, usage, providerRequestId:response.headers.get('x-request-id')?.slice(0,120) || null};
  } catch (error) {
    if (error?.definite) throw error;
    fail(error?.code === 'AI_ADS_PROVIDER_OUTPUT_INVALID' ? error.code : 'AI_ADS_PROVIDER_RESULT_UNCERTAIN', 502);
  }
}
