import {chinaTime,type Context,type Snapshot} from '@shuyu/client-core'
export function addressText(a?:Snapshot|null){
  return a?[a.name,a.phone,a.province,a.province.startsWith(a.city)?'':a.city,a.district,a.detail].filter(Boolean).join(' '):''
}
export function flowTime(time?:string|null){return time?chinaTime(time):''}
export function blockMessage(reason?:string,grace?:string|null){
  if(reason==='FIRST_BOOK')return '先放出一本书，就能加入想读队列。漂流和借阅都可以。'
  if(reason==='PAUSED')return '你主动下架或珍藏了最后一本在架书。放一本书或恢复流转，即可恢复资格。'+(grace?'已有排位的宽限截止至 '+flowTime(grace)+'，期满保留队首和已选中的交接。':'')
  if(reason==='NEGATIVE')return '珍藏资格为负，暂时不能新增排队或接受新书。亲自传出自己上架的漂流书，待对方签收后可恢复 1 次。'
  if(reason==='FULL')return '排队和手里待传的书已占满两个名额。可以退出其他排队，或将手里的书传出、归还，等对方签收后再来。'
  return ''
}
export function flowPath(no:string,c?:Context){
  return c?.cycleId?'/transfers/'+c.cycleId+'?book='+no:'/books/'+no+'/transfer'
}
export function useDeadline(refresh:()=>void){
  let timer:ReturnType<typeof setTimeout>
  onScopeDispose(()=>clearTimeout(timer))
  return (deadline?:string|null,server?:string|null)=>{
    clearTimeout(timer)
    if(deadline&&server){
      const delay=Date.parse(deadline)-Date.parse(server)
      if(delay>0)timer=setTimeout(refresh,delay+60)
    }
  }
}
