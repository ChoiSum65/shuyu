// Public SSR reads never inherit credentials or set a session cookie.
const routes: Record<string,RegExp> = {
  GET: /^(me\/messages|me\/books\/B\d{8}\/(history|archive)|books\/B\d{8}\/candidates|cycles\/[a-zA-Z0-9_-]{1,48}|me\/book-contexts|me\/home(?:\/random)?|editions\/lookup|media\/[a-f0-9-]{36}|session|auth\/csrf|me(\/footprints|\/addresses(\/[a-f0-9-]{36})?|\/books\/B\d{8}\/context)?)$/,
  POST: /^(me\/books\/B\d{8}\/archive|me\/messages\/(read-ordinary|[a-f0-9-]{36}\/(read|acknowledge))|legs\/[a-f0-9-]{36}\/(dispatch|confirm)|books\/B\d{8}\/(cycles|finish|queue\/me)|cycles\/[a-zA-Z0-9_-]{1,48}\/(accept|decline|withdraw|wait|exit|return)|books|media|auth\/(register|login|switch|complete|logout)|me\/addresses)$/,
  PATCH: /^legs\/[a-f0-9-]{36}\/delivery$|^books\/B\d{8}$|^me\/(profile|addresses\/[a-f0-9-]{36})$/,
  DELETE: /^books\/B\d{8}\/queue\/me$|^media\/[a-f0-9-]{36}$|^me\/bookmarks\/B\d{8}$|^me\/addresses\/[a-f0-9-]{36}$/,
  PUT: /^me\/history\/B\d{8}\/seen$|^cycles\/[a-zA-Z0-9_-]{1,48}\/return-address$|^me\/bookmarks\/B\d{8}$|^me\/addresses\/[a-f0-9-]{36}\/default$/,
}
export default defineEventHandler(async event => {
  const path = getRouterParam(event, 'path',{decode:true}) ?? ''
  const method = event.method
  const personal = routes[method]?.test(path)
  if (!personal && !(method==='GET' && /^(home(?:\/activity)?|regions|cities\/[\u3400-\u9fff]{1,24}\/books|books(?:\/(?:random|count|B\d{8}(?:\/(?:queue|journey|neighbors))?))?|readers\/[a-zA-Z0-9_-]{1,40})$/.test(path))) {
    throw createError({statusCode:404})
  }
  setResponseHeader(event, 'cache-control', personal ? 'private, no-store' : 'no-store')
  const headers = new Headers()
  if(personal) for(const key of ['authorization','cookie','x-csrf-token']){
    const value = getHeader(event,key)
    if(value) headers.set(key,value)
  }
  const binary=path==='media'&&method==='POST'
  const picture=path.startsWith('media/')&&method==='GET'
  const query=getQuery(event)
  if(binary){
    const mime=getHeader(event,'content-type')||''
    if(!['image/jpeg','image/png','image/webp'].includes(mime))throw createError({statusCode:415})
    if(Number(getHeader(event,'content-length')||0)>5242880)throw createError({statusCode:413})
    headers.set('content-type',mime)
  }
  const hasBody = method==='PUT'&&(path.startsWith('cycles/')||path.startsWith('me/history/')) || method==='PATCH' || method==='POST' && path!=='auth/logout'
  if(!binary && hasBody && !getHeader(event,'content-type')?.startsWith('application/json')) throw createError({statusCode:415})
  const body = binary ? await readRawBody(event,false) : hasBody ? await readBody(event) : undefined
  const result = await $fetch.raw(useRuntimeConfig(event).apiOrigin + '/api/v1/' + path, {
    method,headers,body,query,responseType:picture?'arrayBuffer':'json',timeout:10000,retry:0,ignoreResponseError:true,redirect:'error',
  }).catch(() => { throw createError({statusCode:503,statusMessage:'API unavailable'}) })
  setResponseStatus(event,result.status)
  if(personal) for(const cookie of result.headers.getSetCookie()) appendResponseHeader(event,'set-cookie',cookie)
  for(const key of ['x-request-id','date']){
    const value=result.headers.get(key)
    if(value) setResponseHeader(event,key,value)
  }
  if(picture && result.status===200){
    setResponseHeader(event,'content-type','image/jpeg')
    setResponseHeader(event,'x-content-type-options','nosniff')
    return new Uint8Array(result._data as ArrayBuffer)
  }
  return picture?null:result._data
})
