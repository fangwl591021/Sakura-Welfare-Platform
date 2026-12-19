import test from 'node:test';
import assert from 'node:assert/strict';
import {modelJson, modelStudioBase} from '../src/model-studio.js';
import {extractActivityPdf} from '../src/activity-pdf-upload.js';
import {generateImage} from '../src/ai-ads/provider.mjs';

const base = 'https://fixture.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';
const env = {DASHSCOPE_BASE_URL:base, DASHSCOPE_API_KEY:'synthetic-test-key'};
const reply = value => Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});

test('AI destinations are limited to the configured Singapore endpoint', async () => {
  for (const bad of ['https://api.openai.com/v1','https://dashscope.aliyuncs.com/compatible-mode/v1',base+'?other=true']) {
    assert.equal(modelStudioBase({...env,DASHSCOPE_BASE_URL:bad}),null);
  }
  for (const image of [false,true]) {
    const content = [{type:'input_text',text:'fixture'}];
    if (image) content.push({type:'input_image',image_url:'data:image/png;base64,YQ=='});
    const result = await modelJson(env,[{role:'user',content}],{},async (url, init)=>{
      assert.equal(url,base+'/chat/completions');
      assert.equal(init.redirect,'error');
      const body=JSON.parse(init.body);
      assert.equal(body.model,image?'qwen3-vl-plus':'qwen-plus');
      if (image) assert.equal(body.messages[0].content[1].image_url.url,content[1].image_url);
      return reply({ok:true});
    });
    assert.deepEqual(result,{ok:true});
  }
});

test('PDF recognition streams the original bytes without a retained file',async () => {
  const data = Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(73874,63)]);
  const sizes=[2,1,5,257,37777,data.length]; let start=0;
  const request=new Request('https://fixture.test/import',{method:'POST',duplex:'half', headers:{'Content-Length':String(data.length)},body:new ReadableStream({
    pull(c){if(start===data.length)return c.close();const end=Math.min(start+sizes.shift(),data.length);c.enqueue(data.subarray(start,end));start=end;}
  })});
  let calls=0;
  const result=await extractActivityPdf(request,env,(e,input,opts)=>modelJson(e,input,opts,async(url,init)=>{
    calls++;assert.equal(url,base+'/chat/completions');
    const payload=await new Response(init.body).json();
    assert.equal(payload.model,'qwen3.8-flash');
    const file=payload.messages[1].content.find(p=>p.type==='file').file;
    assert.equal(file.file_data,'data:application/pdf;base64,'+data.toString('base64'));
    return reply({fields:{title:'測試活動'}});
  }));
  assert.equal(calls,1);assert.equal(result.fields.title,'測試活動');
});

test('generate and edit images with a single validated result',async () => {
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6zokAAAAASUVORK5CYII=';
  for (const references of [[],[{mimeType:'image/png',bytes:Buffer.from(png,'base64')}]]) {
    const result=await generateImage({env,config:{model:'qwen-image-2.1-turbo'},prompt:'fixture',ratio:'4:5',references,fetcher:async(url,init)=>{
      assert.equal(url,base+'/images/generations');const body=JSON.parse(init.body);
      assert.equal(body.n,1);assert.equal(body.size,'1024x1280');assert.equal(body.response_format,'b64_json');
      assert.deepEqual(body.image,references.length?['data:image/png;base64,'+png]:undefined);
      return Response.json({data:[{b64_json:png}]});
    }});
    assert.equal(result.width,1);assert.equal(result.mimeType,'image/png');
  }
});
