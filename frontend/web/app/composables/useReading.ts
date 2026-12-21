import {type Book,type Relations,type Context,received} from '@shuyu/client-core'
export const categories=['文学','社科','艺术','生活','心理','科普']
export function isLive(b:Book){return !['UNLISTED','TREASURED'].includes(b.publicStatus)}
export function trips(b:Book){return received(b)+(b.mode==='DRIFT'?' 次漂流':' 次借阅')}
export function tint(b:Book){
  const colors=['#e9efea','#f3ebe2','#e6eff3','#f3e9e8','#eeeae1','#e4eee9']
  return {'--tint':colors[Number(b.bookNo.slice(-4))%colors.length]}
}
export function useReading(){
  const {user,api,toast,remember}=useAccount()
  const route=useRoute()
  const relations=useState<Relations>('relations',()=>({items:[],city:''}))
  const sequence=useState('relationsRequest',()=>0)
  const contexts=useState<Record<string,Context>>('contexts',()=>({}))
  const pending=useState<string[]>('saving',()=>[])
  const preferred=useState<'grid'|'list'>('layout',()=>'grid')
  const intent=useState('intent',()=>({action:'',bookNo:''}))
  const source=useState('bookSource',()=>({path:'/library',top:0,anchor:''}))
  function rememberBook(no:string){
    source.value={path:safePath(route.fullPath,'/library'),top:window.scrollY,anchor:no}
  }
  const relation=(no:string)=>relations.value.items.find(b=>b.bookNo===no)
  async function refreshRelations(){
    const seq=++sequence.value
    relations.value={items:[],city:''}
    contexts.value={}
    pending.value=[]
    if(!user.value)return
    try{
      const r=await api<Relations>('me/book-contexts')
      if(seq!==sequence.value)return
      relations.value=r
      await Promise.all(r.items.filter(b=>b.queued||b.held||b.published).map(async b=>{
        const c=await api<Context>('me/books/'+b.bookNo+'/context')
        if(seq===sequence.value)contexts.value[b.bookNo]=c
      }))
    }catch{ /* Public books are still readable when the account changes. */ }
  }
  function login(no:string,action:string){
    remember()
    intent.value={action,bookNo:no}
    return navigateTo({path:'/login',query:{from:safePath(route.fullPath),to:'/books/'+no}})
  }
  async function bookmark(no:string){
    if(!user.value)return login(no,'save')
    if(pending.value.includes(no))return
    const item=relation(no)
    const remove=!!item?.saved
    pending.value.push(no)
    const current=sequence.value
    try{
      await api('me/bookmarks/'+no,remove?'DELETE':'PUT')
      if(sequence.value!==current)return
      if(item)item.saved=!remove
      else relations.value.items.unshift({bookNo:no,published:false,held:false,queued:false,saved:true})
      toast(remove?'已取消收藏':'已收藏到我的书架')
    }catch(e){if(current===sequence.value)toast(failure(e).message)}
    finally{pending.value=pending.value.filter(v=>v!==no)}
  }
  return {relations,contexts,relation,refreshRelations,preferred,bookmark,pending,login,rememberBook,source}
}
