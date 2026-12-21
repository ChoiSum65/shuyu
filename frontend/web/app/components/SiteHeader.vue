<script setup lang="ts">
const {user,session,panel,broken,refresh,remember,busy,broadcast,api,toast}=useAccount()
const route=useRoute()
const unread=computed(()=>user.value?.unread??0)
const badge=computed(()=>unread.value>99?'99+':String(unread.value))
function restricted(path:string) {
  return session.value&&!user.value?{path:'/login',query:{from:safePath(route.fullPath),to:path}}:path
}
const account=ref<HTMLElement>()
const menu=ref(false)
const searching=ref(false)
const search=ref<HTMLInputElement>()
const q=ref(String(route.query.q||''))
const items=[
 ['swap','切换账号','switch'],['mail','消息中心','/messages'],['pin','地址管理','/me/addresses'],
 ['shelf','我的书架','/shelf/mine'],['heart','我想读的','/shelf/waiting'],['bookmark','我的收藏','/shelf/saved'],
 ['compass','漂流指南','guide'],['signout','退出登录','logout']
] as const
async function choose(action:string){
  menu.value=false
  if(action==='guide'){panel.value='guide';return}
  if(action==='switch'){
    remember()
    return navigateTo({path:'/login',query:{switch:'1',from:safePath(route.fullPath)}})
  }
  if(action!=='logout')return navigateTo(action)
  if(busy.value)return
  busy.value=true
  try{
    await api('auth/logout','POST')
    const stay=route.path==='/library'||/^\/books\/B\d{8}$/.test(route.path)
    await refresh(true)
    broadcast()
    if(!stay)await navigateTo('/',{replace:true})
    toast('已退出登录')
  }catch(e){toast(failure(e).message)}finally{busy.value=false}
}
async function openSearch(){
  window.scrollTo(0,0)
  menu.value=false
  searching.value=true
  await nextTick()
  search.value?.focus()
}
const shelf=computed(()=>route.path.startsWith('/shelf/'))
const scope=computed(()=>shelf.value?'搜索我的书架':'搜索书名或作者')
let timer:ReturnType<typeof setTimeout>
function applySearch(){
  clearTimeout(timer)
  const same=shelf.value||route.path==='/library'
  if(!same&&!q.value.trim())return
  const query=same?{...route.query}:{}
  delete query.page
  if(q.value.trim())query.q=q.value.trim()
  else delete query.q
  void navigateTo({path:same?route.path:'/library',query},{replace:same})
}
function submit(){
  applySearch()
  searching.value=false
  search.value?.blur()
}
function clear(keep:boolean){
  q.value=''
  applySearch()
  if(keep)search.value?.focus()
  else close()
}
watch(q,()=>{
  if(search.value&&document.activeElement===search.value){
    clearTimeout(timer)
    timer=setTimeout(applySearch,180)
  }
})
function close(){
  menu.value=false
  searching.value=false
}
function outside(e:Event){if(!account.value?.contains(e.target as Node))menu.value=false}
function keys(e:KeyboardEvent){
  if(document.querySelector('dialog[open]'))return
  if(e.key==='Escape'&&!e.isComposing){
    if(searching.value||menu.value||search.value===document.activeElement)e.stopPropagation()
    const returnToStory=search.value===document.activeElement&&!q.value.trim()
    if(search.value===document.activeElement)applySearch()
    close()
    search.value?.blur()
    if(returnToStory)document.querySelector<HTMLElement>('.hp-panel:is(.hp-focused,.hp-city)')?.focus({preventScroll:true})
  }
  if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!(e.target as Element)?.closest('input,textarea,select,[contenteditable]')){
    e.preventDefault()
    void openSearch()
  }
}
watch(()=>route.fullPath,()=>{
  menu.value=false
  if(document.activeElement===search.value&&(shelf.value||route.path==='/library'))return
  clearTimeout(timer)
  searching.value=false
  q.value=String(route.query.q||'')
})
watch(user,(a,b)=>{if(a?.publicId!==b?.publicId)close()})
onMounted(()=>{
  document.addEventListener('pointerdown',outside)
  document.addEventListener('keydown',keys)
  window.addEventListener('resize',close)
})
onBeforeUnmount(()=>{
  clearTimeout(timer)
  document.removeEventListener('pointerdown',outside)
  document.removeEventListener('keydown',keys)
  window.removeEventListener('resize',close)
})
</script>
<template>
  <header id="header">
    <div class="container head" :class="{guest:!user,searching}">
      <IslandBrand/>
      <nav aria-label="主导航">
        <NuxtLink to="/" exact-active-class="active">首页</NuxtLink>
        <NuxtLink to="/library" active-class="active">书库</NuxtLink>
        <NuxtLink :to="restricted('/shelf/mine')" @click="remember" :class="{active:route.path.startsWith('/shelf')}">我的书架</NuxtLink>
        <button class="nav-guide" @click="panel='guide'">漂流指南</button>
      </nav>
      <div class="head-tools">
        <button class="mob-search" aria-label="搜索" @click="openSearch"><Glyph name="search"/></button>
        <form class="searchbox" :class="{filled:q}" role="search" @submit.prevent="submit">
          <button type="submit" aria-label="提交搜索"><Glyph name="search"/></button>
          <input ref="search" v-model="q" :aria-label="scope" :placeholder="scope" autocomplete="off" enterkeyhint="search" maxlength="80"/>
          <kbd>/</kbd>
          <button type="button" class="clear" aria-label="清除搜索" @click="clear(true)"><Glyph name="close"/></button>
          <button type="button" class="cancel-search" @click="clear(false)">取消</button>
        </form>
        <NuxtLink v-if="route.path!=='/publish'" class="pill solid publish" :to="restricted('/publish')" @click="remember" aria-label="放一本书"><span><Glyph name="plus"/></span><span>放一本书</span></NuxtLink>
        <button v-if="broken" @click="refresh()">重试</button>
        <template v-else-if="user">
          <NuxtLink class="ac-mail" to="/messages" aria-label="消息中心"><Glyph name="mail" :size="21"/><b v-if="unread">{{badge}}</b></NuxtLink>
          <div ref="account" class="account-menu">
            <button class="user" aria-label="个人菜单" :aria-expanded="menu" @click="menu=!menu"><Face :index="user.avatar"/><i v-if="unread" class="ac-dot"/><Glyph name="down"/></button>
            <div v-if="menu" id="float">
              <button class="profile" @click="choose('/me')"><Face :index="user.avatar"/><div><b class="ellipsis">{{ user.name }}</b><p>个人主页</p></div><Glyph name="right" :size="15"/></button>
              <template v-for="([icon,label,action],i) in items" :key="action">
                <div v-if="[0,3,7].includes(i)" class="ac-line"/>
                <button @click="choose(action)"><Glyph :name="icon"/>{{ label }}<span v-if="icon==='mail'&&unread" class="ac-num">{{badge}}</span></button>
              </template>
            </div>
          </div>
        </template>
        <div v-else-if="session" class="guest-actions">
          <NuxtLink v-for="path in ['login','register']" :key="path" :to="{path:'/'+path,query:{from:safePath(route.fullPath)}}" @click="remember">{{ path==='login'?'登录':'注册' }}</NuxtLink>
        </div>
      </div>
    </div>
  </header>
</template>
