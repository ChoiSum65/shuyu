import type { Session, Problem } from '@shuyu/client-core'

export function failure(e:unknown) {
  const data=(e as {data?:Problem})?.data
  return {field:Object.keys(data?.fieldErrors??{})[0]||'',message:data?.message||'暂时无法连接，请稍后重试'}
}

export function safePath(path:unknown,fallback='/') {
  return typeof path==='string' && /^\/(?:library|me(?:\/addresses)?|transfers\/[\w-]{1,48}|messages|publish|shelf\/(?:mine|waiting|saved|past)|readers\/[\w-]+|books\/B\d{8}(?:\/transfer)?)?(?:\?[^#\\\s]*)?$/.test(path)?path:fallback
}
export function sourceName(path:string) {
  const page=path.split('?')[0]||'/'
  if(page==='/')return '首页'
  if(page==='/messages')return '消息中心'
  if(page==='/me/addresses')return '地址管理'
  if(page==='/me')return '个人主页'
  if(page.startsWith('/shelf/'))return '我的书架'
  if(page.startsWith('/readers/'))return '读者主页'
  if(page.startsWith('/transfers/')||page.endsWith('/transfer'))return '交接详情'
  if(page.startsWith('/books/'))return '书籍详情'
  return '书库'
}
export function isPrivate(path:string) {
  return /^\/(me|publish|shelf|messages|transfers)(\/|$)|\/transfer$/.test(path)
}
export function useAccount(){
  const session=useState<Session|null>('identity',()=>null)
  const user=computed(()=>session.value?.user)
  const epoch=useState('accountEpoch',()=>0)
  const sequence=useState('accountRequest',()=>0)
  const notice=useState('notice',()=>'')
  const panel=useState('panel',()=>'')
  const busy=useState('changing',()=>false)
  const broken=useState('offline',()=>false)
  const origin=useState('origin',()=>({path:'/',top:0}))
  const route=useRoute()
  function toast(message:string){
    notice.value=message
    setTimeout(()=>{ if(notice.value===message) notice.value='' },2800)
  }
  function broadcast(){
    const channel=new BroadcastChannel('shuyu-session')
    channel.postMessage('refresh')
    channel.close()
  }
  async function refresh(force=false){
    const request=++sequence.value
    try {
      const result=await $fetch<Session>('/api/v1/session',{retry:0,cache:'no-store'})
      if(request!==sequence.value)return
      broken.value=false
      if(force || user.value?.publicId!==result.user?.publicId){
        epoch.value++
        panel.value=''
        notice.value=''
      }
      session.value=result
    }catch{
      if(request!==sequence.value)return
      epoch.value++
      session.value=null
      broken.value=true
    }
  }
  async function api<T>(path:string,method:'GET'|'POST'|'PATCH'|'DELETE'|'PUT'='GET',body?:object) {
    const start=epoch.value
    try{
      const value=await $fetch<T>('/api/v1/'+path,{
        method,body,retry:0,cache:'no-store',timeout:12000,
        headers:method==='GET'?{}:{'x-csrf-token':session.value?.csrf||''}
      })
      if(start!==epoch.value)throw new Error('Account changed')
      return value
    }catch(e){
      const code=(e as {data?:Problem})?.data?.code
      if(start===epoch.value && (code==='SESSION_REQUIRED'||code==='REQUEST_EXPIRED'))await refresh()
      throw e
    }
  }
  function remember() {origin.value={path:safePath(route.fullPath),top:window.scrollY}}
  async function resume(path:string) {
    await navigateTo(safePath(path),{replace:true})
    if(path===origin.value.path)requestAnimationFrame(()=>window.scrollTo(0,origin.value.top))
  }
  return {session,user,epoch,notice,panel,broken,busy,origin,refresh,api,broadcast,remember,resume,toast}
}
