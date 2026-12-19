const allowedBase = /^https:\/\/(?:dashscope-intl\.aliyuncs\.com|[a-z0-9-]+\.ap-southeast-1\.maas\.aliyuncs\.com)\/compatible-mode\/v1\/?$/;

// Manual releases inherit Worker bindings. Use the approved Sakura workspace when no override exists.
const sakuraWorkspace = 'https://ws-w6wlkxli1mhdavh2.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';

export function modelStudioBase(env) {
  const base = String(env.DASHSCOPE_BASE_URL ?? sakuraWorkspace).trim();
  return allowedBase.test(base) && env.DASHSCOPE_API_KEY ? base.replace(/\/$/, '') : null;
}

export async function modelJson(env, input, options = {}, send = fetch) {
  const base = modelStudioBase(env);
  if (!base) throw new Error('阿里雲 AI 尚未設定');
  let hasImage = false, hasPdf = false;
  const messages = input.map(({role, content}) => ({
    role, content: typeof content === 'string' ? content : content.map(part => {
      switch (part.type) {
        case 'input_text': return {type:'text', text:part.text};
        case 'input_image':
          hasImage = true;
          return {type:'image_url', image_url:{url:part.image_url}};
        case 'input_file':
          hasPdf = true;
          return {type:'file', file:{filename:'activity.pdf', file_data:part.file_data}};
        default: throw new Error('Unsupported AI input');
      }
    })
  }));
  const payload = JSON.stringify({
    model: hasPdf ? 'qwen3.8-flash' : hasImage ? 'qwen3-vl-plus' : 'qwen-plus',
    messages, stream:false, ...(hasImage ? {} : {enable_thinking:false}),
    ...(options.maxOutputTokens ? {max_tokens:options.maxOutputTokens} : {})
  });
  const body = options.pdfBody ? options.pdfBody(payload) : payload;
  const response = await send(base + '/chat/completions', {
    method:'POST', redirect:'error', signal:options.signal,
    headers:{Authorization:'Bearer ' + env.DASHSCOPE_API_KEY, 'Content-Type':'application/json'},
    body, ...(options.pdfBody ? {duplex:'half'} : {})
  });
  if (!response.ok) throw new Error('阿里雲 AI 呼叫失敗 (' + response.status + ')');
  const result = (await response.json()).choices?.[0];
  if (result?.finish_reason !== 'stop' || typeof result.message?.content !== 'string') throw new Error('阿里雲回覆不完整');
  const value = result.message.content.trim();
  return JSON.parse(value.match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)?.[1] ?? value);
}
